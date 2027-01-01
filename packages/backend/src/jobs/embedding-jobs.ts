import { prepareVectorAttempt } from "./vector-attempt";
import { embeddingExtractionPayloadSchema } from "@solid-imager/core/search";
import type { batchCcipExtractionRequestSchema } from "@solid-imager/core/tagging";
import { sql } from "drizzle-orm";
import { db } from "../db";
import type { Job, JobOutput } from "@solid-imager/core/jobs";

import {
	selectEmbeddingTargets,
	queueFixedBatch,
} from "../services/ai-batch-targets";

import { logger } from "../logger";

import { getEmbeddingSearchService } from "../services/embedding-search-service";

export async function countEmbeddingTargets(
	input: typeof batchCcipExtractionRequestSchema.infer,
): Promise<number> {
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(selectEmbeddingTargets(db, input).as("targets"));
	return Number(row?.count ?? 0);
}

/** One snapshot fixes the target list even when media are added or updated during indexing. */
export async function queueEmbeddingBatch(
	input: typeof batchCcipExtractionRequestSchema.infer,
) {
	return queueFixedBatch(db, {
		kind: "embedding",
		mediaSourceId: input.mediaSourceId,
		force: input.force,
	});
}

export async function processEmbeddingExtractionJob(
	job: Job,
	output?: JobOutput,
): Promise<void> {
	const input = embeddingExtractionPayloadSchema.assert(job.payload);
	if (!job.mediaSourceId)
		throw new Error("Embedding extraction requires a media source");
	const context = {
		jobId: job.id,
		parentId: job.parentId,
		mediaSourceId: job.mediaSourceId,
		mediaId: input.mediaId,
		force: input.force,
	};
	const startedAt = performance.now();
	logger.info(context, "EmbeddingGemma 2 extraction started");
	try {
		await getEmbeddingSearchService().extract(
			job.mediaSourceId,
			input.mediaId,
			input.force,
			await prepareVectorAttempt(
				job,
				job.mediaSourceId,
				[input.mediaId],
				output,
			),
		);
		logger.info(
			{ ...context, durationMs: Math.round(performance.now() - startedAt) },
			"EmbeddingGemma 2 extraction completed",
		);
	} catch (err) {
		logger.error(
			{
				...context,
				err,
				durationMs: Math.round(performance.now() - startedAt),
			},
			"EmbeddingGemma 2 extraction failed",
		);
		throw err;
	}
}
