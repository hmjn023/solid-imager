import type { Job } from "@solid-imager/core/jobs";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import fc from "fast-check";
import { beforeAll, afterAll, it, expect } from "vitest";
import { activeRuns as jobs } from "../run-storage";
import { mediaSources, medias } from "../schema";
import { createTestDatabase } from "../tests/test-database";
import { createJobRepository } from "./job-repository";
let fixture: Awaited<ReturnType<typeof createTestDatabase>>;
const repo = createJobRepository(() => fixture.database);
const sources = [crypto.randomUUID(), crypto.randomUUID()];
const mediaId = crypto.randomUUID();
beforeAll(async () => {
	fixture = await createTestDatabase({ retireJobs: true });
	await fixture.database.insert(mediaSources).values(
		sources.map((id) => ({
			id,
			name: id,
			type: "local" as const,
			connectionInfo: { path: "/unused" },
		})),
	);
	await fixture.database.insert(medias).values({
		id: mediaId,
		mediaSourceId: sources[0],
		fileName: "x",
		filePath: "x",
		mediaType: "image",
		width: 1,
		height: 1,
	});
});
afterAll(async () => {
	await fixture.client.close();
});
const law = "shared-worker-capacity";
const types = [
	"auto_tagging",
	"extract_ccip_vector",
	"processMedia",
	"downloadImage",
	"generate_thumbnail",
	"source_export",
	"region_tagging",
];
oracleProperty({
	id: law,
	law: {
		statement:
			"Independent workers share each pool's slots, and releasing one claim only frees its pool.",
		authority: "#619",
		limits:
			"Sequential PGlite claims; two connections are exercised by the PostgreSQL rehearsal.",
	},
	owns: ["src/repositories/job-repository.ts#claimPending"],
	histories: {
		arbitrary: fc.array(fc.integer({ min: 0, max: 7 }), {
			minLength: 2,
			maxLength: 12,
		}),
		fixedSeeds: [619],
		runs: 15,
		fixed: [
			{ name: "two workers", history: [0, 6, 1, 2, 3, 4, 4, 5, 5, 7, 1] },
		],
	},
	model: (history) => {
		const held: number[] = [];
		return history.map((index) => {
			if (index === 7) held.shift();
			else {
				const pool = [
					"ai",
					"ai",
					"general",
					"general",
					"thumbnail",
					"export",
					"ai",
				];
				const used = held.filter(
					(active) => pool[active] === pool[index],
				).length;
				if (used < (index < 4 || index === 6 ? 2 : 1)) held.push(index);
			}
			return [...held];
		});
	},
	driver: async (history, observe) => {
		await fixture.database.delete(jobs);
		const held: Job[] = [];
		for (const [step, index] of history.entries()) {
			if (index === 7) {
				const job = held.shift();
				if (job)
					await repo.finishAttempt(
						job.id,
						1,
						{ status: "completed", result: null },
						job.claimToken,
					);
			} else {
				await repo.create({ type: types[index] });
				held.push(
					...(await repo.claimPending(1, {
						includeTypes: [types[index]],
						poolLimit: index < 4 || index === 6 ? 2 : 1,
					})),
				);
			}
			observe(
				"slots " + step,
				held.map((job) => types.indexOf(job.type)),
			);
		}
	},
	check: (_history, trace, expected) => {
		for (const [i, row] of expected.entries()) {
			const failure = differs("slots " + i, law, trace[i]?.value, row);
			if (failure) return failure;
		}
		return pass;
	},
	calibrations: [
		{
			name: "overbook",
			law,
			history: { fixed: "two workers" },
			corrupt: (trace) =>
				trace.map((entry) => ({ ...entry, value: [0, 0, 0] })),
		},
	],
});
it("serializes transfers only within a source, including a multi-row claim", async () => {
	await fixture.database.delete(jobs);
	for (const mediaSourceId of [sources[0], sources[0], sources[1]])
		await repo.create({ type: "source_restore", mediaSourceId });
	const claimed = await repo.claimPending(3, {
		includeTypes: ["source_restore"],
		poolLimit: 3,
	});
	expect(claimed).toHaveLength(2);
	expect(new Set(claimed.map((job) => job.mediaSourceId))).toEqual(
		new Set(sources),
	);
	expect(
		await repo.claimPending(1, {
			includeTypes: ["source_restore"],
			poolLimit: 3,
		}),
	).toEqual([]);
});
it.each([
	"processMedia",
	"auto_tagging",
	"extract_ccip_vector",
	"extract_embedding_vector",
])(
	"coalesces %s across single and bulk admissions but separates revisions",
	async (type) => {
		await fixture.database.delete(jobs);
		const request = {
			type,
			mediaSourceId: sources[0],
			payload: { mediaId, sourcePath: "/unused" },
		};
		const first = await repo.create(request);
		expect((await repo.create(request)).id).toBe(first.id);
		expect(await repo.createIfUnique(request)).toBeNull();
		expect(await repo.enqueueMany([request, request])).toBe(0);
		await fixture.database
			.update(medias)
			.set({ modifiedAt: sql`modified_at + interval '1 microsecond'` })
			.where(eq(medias.id, mediaId));
		expect(await repo.enqueueMany([request, request])).toBe(1);
		expect(
			await repo.createIfUnique({
				...request,
				payload: {
					...request.payload,
					...(type !== "processMedia"
						? { force: true }
						: { skipMetadataExtraction: true }),
				},
			}),
		).not.toBeNull();
	},
);
it.each([
	"processMedia",
	"auto_tagging",
	"extract_ccip_vector",
	"extract_embedding_vector",
])("surfaces cancelling %s in bulk admission", async (type) => {
	await fixture.database.delete(jobs);
	const request = {
		type,
		mediaSourceId: sources[0],
		payload: { mediaId, sourcePath: "/unused" },
	};
	const work = await repo.create(request);
	await repo.claimPending(1);
	await repo.requestCancellation(work.id);
	await expect(
		repo.enqueueMany([request], { ignoreConflicts: true }),
	).rejects.toThrow(/cancel/i);
});
