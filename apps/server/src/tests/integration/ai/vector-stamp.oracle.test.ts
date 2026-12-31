import { extractionPayloadSchema } from "@solid-imager/backend/jobs/job-payloads";
import { migrateSavedBatches } from "@solid-imager/backend/services/ai-batch-targets";
import { retireTestJobs } from "@solid-imager/db/testing";
import type { VectorJobAttempt } from "@solid-imager/core/jobs";
import { createRunServices, lockVectorWrite } from "@solid-imager/db";
import { activeRuns as jobs } from "@solid-imager/db";
import { mediaSources, medias } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import * as fc from "fast-check";
import { beforeAll, vi } from "vitest";
import { db } from "@solid-imager/backend/db";
import { prepareVectorAttempt } from "@solid-imager/backend/jobs/vector-attempt";
async function simulateCcip(
	job: import("@solid-imager/core/jobs").Job,
	output?: import("@solid-imager/core/jobs").JobOutput,
) {
	const { mediaId, force } = extractionPayloadSchema.assert(job.payload);
	const source = job.mediaSourceId;
	if (!source) throw new Error("Missing source");
	await extract(
		source,
		mediaId,
		force,
		await prepareVectorAttempt(job, source, [mediaId], output),
	);
}
import { processEmbeddingExtractionJob } from "@solid-imager/backend/jobs/embedding-jobs";
import { services } from "@solid-imager/backend/service-registry";

const { extract } = vi.hoisted(() => ({
	extract: vi.fn(),
}));
vi.mock("@solid-imager/backend/services/ccip-vector-service", () => ({
	ccipVectorService: { extract },
}));
vi.mock("@solid-imager/backend/services/embedding-search-service", () => ({
	getEmbeddingSearchService: () => ({ extract }),
}));
const repo = createRunServices(() => db);
const mediaSourceId = crypto.randomUUID();
const ids = [crypto.randomUUID(), crypto.randomUUID()].sort((a, b) =>
	a.localeCompare(b),
);
const modifiedAt = new Date("2026-01-01T00:00:00.000Z");
beforeAll(async () => {
	await retireTestJobs(db);
	services.registerJobRepository(repo);
	await db.insert(mediaSources).values({
		id: mediaSourceId,
		type: "local",
		connectionInfo: { path: "/unused" },
		name: "stamp",
	});
	await db.insert(medias).values(
		ids.map((id) => ({
			id,
			mediaSourceId,
			filePath: id,
			fileName: id,
			mediaType: "image" as const,
			width: 1,
			height: 1,
			modifiedAt,
		})),
	);
});
const LAW = "batch-vectors-reject-submillisecond-edits";
const KINDS = ["chunk", "ccip", "embedding", "legacy"] as const;
oracleProperty({
	id: LAW,
	law: {
		statement:
			"Only records with the same exact source timestamp before and after inference may be written.",
		authority: "#956",
		limits:
			"Two PGlite media rows and synthetic inference. The worker and vector write lock are real.",
	},
	owns: [
		"packages/backend/src/jobs/media-tickets.ts#processMediaTicket",
		"packages/backend/src/jobs/embedding-jobs.ts#processEmbeddingExtractionJob",
	],
	histories: {
		arbitrary: fc.record({
			kind: fc.constantFrom(...KINDS),
			delta: fc.integer({ min: 0, max: 999 }),
		}),
		fixedSeeds: [619],
		runs: 8,
		fixed: [
			...KINDS.map((kind) => ({ name: kind, history: { kind, delta: 1 } })),
			...KINDS.map((kind) => ({
				name: kind + " unchanged",
				history: { kind, delta: 0 },
			})),
		],
	},
	model: ({ delta }) => delta === 0,
	driver: async ({ kind, delta }, observe) => {
		await db.delete(jobs);
		await db.update(medias).set({ modifiedAt });
		const type =
			kind === "chunk" || kind === "ccip"
				? "extract_ccip_vector"
				: "extract_embedding_vector";
		const parent = await repo.create({
			type: "import_batch_target",
			status: "in_progress",
			mediaSourceId,
		});
		const job = await repo.create({
			type: kind === "legacy" ? "extract_embedding_batch" : type,
			mediaSourceId,
			status: kind === "legacy" || kind === "chunk" ? "pending" : "in_progress",
			attemptCount: 1,
			parentId: kind === "legacy" || kind === "chunk" ? null : parent.id,
			payload:
				kind === "chunk"
					? { mediaIds: ids }
					: kind === "legacy"
						? {
								mediaSourceId,
								force: true,
								total: 2,
								cursor: ids[0],
								processed: 1,
							}
						: { mediaId: ids[1] },
		});
		let accepted: boolean | undefined;
		const probe = async (owner: VectorJobAttempt) => {
			await db
				.update(medias)
				.set({
					modifiedAt: sql`modified_at + ${delta}::int * interval '1 microsecond'`,
				})
				.where(eq(medias.id, ids[1]));
			try {
				await db.transaction((tx) =>
					lockVectorWrite(
						tx,
						owner,
						type,
						[ids[1]].map((mediaId) => ({
							mediaId,
							mediaModifiedAt: modifiedAt,
							model: "fixture",
							version: 1,
						})),
					),
				);
				accepted = true;
			} catch (error) {
				if (
					!(error instanceof Error) ||
					error.message !== "Vector job no longer current"
				)
					throw error;
				accepted = false;
			}
		};
		extract.mockImplementation(
			async (...args: [string, string, boolean, VectorJobAttempt]) => {
				const [, id, , owner] = args;
				if (id === ids[1]) await probe(owner);
				return { skipped: false };
			},
		);
		if (kind === "chunk") {
			await migrateSavedBatches(db);
			await migrateSavedBatches(db);
			const children = await repo.claimPending(3);
			if (children.length !== 2) throw new Error("Chunk was not split");
			for (const child of children) await simulateCcip(child, {});
		} else if (kind === "legacy") {
			await migrateSavedBatches(db);
			await migrateSavedBatches(db);
			const children = await repo.claimPending(3);
			if (
				children.length !== 1 ||
				(await repo.findById(job.id))?.type !== "batch_embedding_parent"
			)
				throw new Error("Cursor replayed or parent lost");
			await processEmbeddingExtractionJob(children[0], {});
		} else if (kind === "embedding")
			await processEmbeddingExtractionJob(job, {});
		else await simulateCcip(job, {});
		observe("accepted", accepted);
	},
	check: (history, trace, expected) =>
		differs("accepted " + history.kind, LAW, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "rounded timestamp",
			law: LAW,
			history: { fixed: "chunk" },
			corrupt: (trace) => trace.map((entry) => ({ ...entry, value: true })),
		},
	],
});
