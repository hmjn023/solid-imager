import {
	claimSourceSync,
	finishSourceSync,
	recordSourceChange,
} from "@solid-imager/db";
import {
	mediaSources,
	sourceChanges,
	sourceSyncRuns,
} from "@solid-imager/db/schema";
import { oracleProperty, differs, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { db } from "@solid-imager/backend/db";

async function source() {
	const [s] = await db
		.insert(mediaSources)
		.values({
			name: crypto.randomUUID(),
			type: "local",
			connectionInfo: { path: "/unused" },
		})
		.returning();
	return s.id;
}
const law = "source-sync-generation";
oracleProperty({
	id: law,
	law: {
		statement:
			"A completed full scan only acknowledges path revisions it claimed, even after delete and recreate.",
		authority: "#621",
		limits: "One path, real PGlite transactions.",
	},
	owns: ["packages/backend/src/services/directory-sync-service.ts"],
	histories: {
		arbitrary: fc.array(
			fc.constantFrom("claim", "upsert", "delete", "finish", "fail"),
			{ minLength: 1, maxLength: 10 },
		),
		runs: 6,
		fixedSeeds: [621],
		fixed: [
			{
				name: "recreate",
				history: [
					"upsert",
					"claim",
					"delete",
					"upsert",
					"finish",
					"claim",
					"finish",
				],
			},
			{
				name: "late deletion",
				history: ["upsert", "claim", "delete", "finish", "claim", "fail"],
			},
		],
	},
	model: (actions) => {
		let generation = 0,
			target: number | null = null,
			operation: string | null = null;
		return actions.map((action) => {
			if (action === "claim") target ??= generation;
			else if (action === "finish" || action === "fail") {
				if (action === "finish" && target === generation) operation = null;
				target = null;
			} else {
				generation++;
				operation = action;
			}
			return { operation, revision: operation ? generation : null };
		});
	},
	driver: async (actions, observe) => {
		const id = await source();
		try {
			let claim: Awaited<ReturnType<typeof claimSourceSync>> = null;
			for (const action of actions) {
				if (action === "claim") {
					const next = await claimSourceSync(db, id);
					if (claim) expect(next).toBeNull();
					else claim = next;
				} else if (action === "finish" || action === "fail") {
					if (claim) await finishSourceSync(db, claim, action === "finish");
					claim = null;
				} else await recordSourceChange(db, id, "one.png", action);
				const [change] = await db
					.select()
					.from(sourceChanges)
					.where(eq(sourceChanges.sourceId, id));
				observe(action, {
					operation: change?.operation ?? null,
					revision: change ? Number(change.revision) : null,
				});
			}
		} finally {
			await db.delete(mediaSources).where(eq(mediaSources.id, id));
		}
	},
	check: (actions, trace, expected) =>
		differs(
			actions.join(","),
			law,
			trace.map((t) => t.value),
			expected,
		) ?? pass,
	calibrations: [
		{
			name: "lost recreation",
			law,
			history: { fixed: "recreate" },
			corrupt: (trace) => trace.slice(1),
		},
	],
});
it("rejects completion by an expired source owner", async () => {
	const id = await source();
	const first = await claimSourceSync(db, id);
	if (!first) throw new Error("claim");
	await db
		.update(sourceSyncRuns)
		.set({ leaseExpiresAt: sql`now()-interval '1 second'` })
		.where(eq(sourceSyncRuns.sourceId, id));
	const second = await claimSourceSync(db, id);
	expect(second?.claimToken).not.toBe(first.claimToken);
	await expect(finishSourceSync(db, first, true)).rejects.toThrow("lease lost");
	await db.delete(mediaSources).where(eq(mediaSources.id, id));
});
it("serializes a directory scan against export and restore", async () => {
	const { JobRepository } =
		await import("@solid-imager/backend/db/repositories");
	const id = await source();
	const claim = await claimSourceSync(db, id);
	if (!claim) throw new Error("claim");
	await JobRepository.create({
		type: "source_export",
		mediaSourceId: id,
		payload: {},
	});
	expect(
		await JobRepository.claimPending(1, { includeTypes: ["source_export"] }),
	).toHaveLength(0);
	await finishSourceSync(db, claim, true);
	expect(
		await JobRepository.claimPending(1, { includeTypes: ["source_export"] }),
	).toHaveLength(1);
	expect(await claimSourceSync(db, id)).toBeNull();
	await db.delete(mediaSources).where(eq(mediaSources.id, id));
});
