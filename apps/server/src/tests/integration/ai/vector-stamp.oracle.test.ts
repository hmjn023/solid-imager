import type { VectorJobAttempt } from "@solid-imager/core/jobs";
import { createJobRepository, lockVectorWrite } from "@solid-imager/db";
import { jobs, mediaSources, medias } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import fc from "fast-check";
import { beforeAll, vi } from "vitest";
import { db } from "~/infrastructure/db";
import { processCcipExtractionJob } from "~/infrastructure/jobs/ccip-jobs";
import {
	processEmbeddingExtractionJob,
	processEmbeddingBatchJob,
} from "~/infrastructure/jobs/embedding-jobs";
import { services } from "~/infrastructure/service-registry";

const { extract, extractBatch } = vi.hoisted(() => ({
	extract: vi.fn(),
	extractBatch: vi.fn(),
}));
vi.mock("~/infrastructure/services/ccip-vector-service", () => ({
	ccipVectorService: { extract, extractBatch },
}));
vi.mock("~/infrastructure/services/embedding-search-service", () => ({
	getEmbeddingSearchService: () => ({ extract }),
}));
const repo = createJobRepository(() => db);
const mediaSourceId = crypto.randomUUID();
const ids = [crypto.randomUUID(), crypto.randomUUID()].sort((a, b) =>
	a.localeCompare(b),
);
const modifiedAt = new Date("2026-01-01T00:00:00.000Z");
beforeAll(async () => {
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
const law = "batch-vectors-reject-submillisecond-edits";
const kinds = ["chunk", "ccip", "embedding", "legacy"] as const;
oracleProperty({
	id: law,
	law: {
		statement:
			"Only records with the same exact source timestamp before and after inference may be written.",
		authority: "#956",
		limits:
			"Two PGlite media rows and synthetic inference. The worker and vector write lock are real.",
	},
	owns: [
		"src/infrastructure/jobs/ccip-jobs.ts#processCcipExtractionJob",
		"src/infrastructure/jobs/embedding-jobs.ts#processEmbeddingExtractionJob",
	],
	histories: {
		arbitrary: fc.record({
			kind: fc.constantFrom(...kinds),
			delta: fc.integer({ min: 0, max: 999 }),
		}),
		fixedSeeds: [619],
		runs: 8,
		fixed: [
			...kinds.map((kind) => ({ name: kind, history: { kind, delta: 1 } })),
			...kinds.map((kind) => ({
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
			status: "in_progress",
			attemptCount: 1,
			parentId: kind === "legacy" ? null : parent.id,
			payload:
				kind === "chunk"
					? { mediaIds: ids }
					: kind === "legacy"
						? { mediaSourceId, force: true, total: 2 }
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
						(kind === "chunk" ? ids : [ids[1]]).map((mediaId) => ({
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
		extract.mockImplementation(async (_source, id, _force, owner) => {
			if (id === ids[1]) await probe(owner);
			return { skipped: false };
		});
		extractBatch.mockImplementation(
			async (_source, _ids, _force, _parallel, owner) => {
				await probe(owner);
				return ids.map(() => ({ status: "fulfilled" }));
			},
		);
		if (kind === "legacy") await processEmbeddingBatchJob(job);
		else if (kind === "embedding") await processEmbeddingExtractionJob(job, {});
		else await processCcipExtractionJob(job, {});
		observe("accepted", accepted);
	},
	check: (_history, trace, expected) =>
		differs("accepted", law, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "rounded timestamp",
			law,
			history: { fixed: "chunk" },
			corrupt: (trace) => trace.map((entry) => ({ ...entry, value: true })),
		},
	],
});
