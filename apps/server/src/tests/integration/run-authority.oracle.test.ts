import {
	activeRuns,
	authority,
	inspectRuntime,
	switchRuntime,
	switchImports,
} from "@solid-imager/db";
import { jobs } from "@solid-imager/db/schema";
import { oracleProperty, differs, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import fc from "fast-check";
import { expect, it } from "vitest";
import { db } from "~/infrastructure/db";
import { JobRepository } from "~/infrastructure/db/repositories";

async function prepareImports() {
	const state = await db.transaction((tx) => authority(tx, "imports"));
	await switchImports(db, "dedicated", state.epoch);
}
const law = "runtime-authority";
const clean = { missing: 0, extra: 0, changed: 0 };
oracleProperty({
	id: law,
	law: {
		statement:
			"Backfill, single-authority activation and rollback preserve parent membership, IDs, attempts and scheduled retries.",
		authority: "#621",
		limits: "Isolated PGlite, quiesced writers.",
	},
	owns: ["src/infrastructure/jobs/download-jobs.ts"],
	histories: {
		arbitrary: fc.array(fc.constantFrom("retry", "activate", "rollback"), {
			minLength: 1,
			maxLength: 7,
		}),
		runs: 4,
		fixedSeeds: [621],
		fixed: [
			{
				name: "both directions",
				history: [
					"retry",
					"activate",
					"retry",
					"rollback",
					"activate",
					"rollback",
				],
			},
		],
	},
	model: (actions) => {
		let dedicated = false,
			retries = 0;
		return actions.map((action) => {
			if (action === "retry") retries++;
			else dedicated = action === "activate";
			return { legacy: dedicated ? 0 : 3, retries };
		});
	},
	driver: async (actions, observe) => {
		await db.delete(activeRuns);
		const { state } = await db.transaction(inspectRuntime);
		let epoch = state.epoch;
		let dedicated = state.authority === "dedicated";
		if (dedicated) {
			await switchRuntime(db, "rollback", epoch++);
			dedicated = false;
		}
		await prepareImports();
		const root = crypto.randomUUID(),
			target = crypto.randomUUID(),
			id = crypto.randomUUID();
		await db.insert(activeRuns).values([
			{ id: root, type: "import_batch_parent", status: "in_progress" },
			{
				id: target,
				type: "import_batch_target",
				parentId: root,
				status: "in_progress",
			},
			{
				id,
				parentId: target,
				type: "downloadImage",
				payload: { targetUrl: "https://example.org/" },
				availableAt: new Date("2030-01-01"),
			},
		]);
		await switchRuntime(db, "prepare", epoch++);
		for (const action of actions) {
			if (action === "retry")
				await db
					.update(activeRuns)
					.set({ retryCount: sql`retry_count+1` })
					.where(eq(activeRuns.id, id));
			else if ((action === "activate") !== dedicated) {
				await switchRuntime(db, action, epoch++);
				dedicated = !dedicated;
			}
			if (!dedicated)
				expect((await db.transaction(inspectRuntime)).diff).toEqual(clean);
			const [run] = await db
				.select()
				.from(activeRuns)
				.where(eq(activeRuns.id, id));
			expect(run).toMatchObject({
				parentId: target,
				availableAt: new Date("2030-01-01"),
			});
			observe(action, {
				legacy: (await db.select().from(jobs)).length,
				retries: run.retryCount,
			});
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
			name: "lost run",
			law,
			history: { fixed: "both directions" },
			corrupt: (trace) => trace.slice(1),
		},
	],
});

it("fences old writers, rejects rollback during a claim and cascades across partitions", async () => {
	await db.delete(activeRuns);
	let { state } = await db.transaction(inspectRuntime);
	await prepareImports();
	if (!state.epoch) state = await switchRuntime(db, "prepare", 0);
	if (state.authority === "legacy")
		state = await switchRuntime(db, "activate", state.epoch);
	await expect(
		db.insert(jobs).values({ type: "downloadImage" }),
	).rejects.toThrow();
	const [parent] = await db
		.insert(activeRuns)
		.values({ type: "batch_ccip_parent", status: "in_progress" })
		.returning();
	await db
		.insert(activeRuns)
		.values({ parentId: parent.id, type: "batch_ccip_dispatch", payload: {} });
	expect(await JobRepository.claimPending(1)).toHaveLength(1);
	await expect(switchRuntime(db, "rollback", state.epoch)).rejects.toThrow(
		"Drain",
	);
	await db.delete(activeRuns).where(eq(activeRuns.id, parent.id));
	expect(await db.select().from(activeRuns)).toHaveLength(0);
});
