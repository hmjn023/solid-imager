import { prepareVectorAttempt } from "./vector-attempt";
import { batchPayloadSchema } from "~/infrastructure/jobs/job-payloads";
import {
	JobOutputError,
	activeClaim,
	createJobRepository,
	vectorStamp,
} from "@solid-imager/db";
import {
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	embeddingExtractionPayloadSchema,
} from "@solid-imager/core/search";
import { batchCcipExtractionRequestSchema } from "@solid-imager/core/tagging";
import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { db } from "~/infrastructure/db";
import type { Job, JobOutput } from "@solid-imager/core/jobs";
import { activeRuns as jobs } from "@solid-imager/db";
import {
	imageEmbeddings,
	medias,
	mediaSources,
} from "~/infrastructure/db/schema";
import { RealtimeEventBus } from "~/infrastructure/events/realtime-event-bus";
import { logger } from "~/infrastructure/logger";
import { services } from "~/infrastructure/service-registry";
import { getEmbeddingSearchService } from "~/infrastructure/services/embedding-search-service";

function targetQuery(
	input: z.infer<typeof batchCcipExtractionRequestSchema>,
	cursor?: string,
) {
	return db
		.select({
			id: medias.id,
			stamp: vectorStamp.as("vector_stamp"),
			mediaSourceId: medias.mediaSourceId,
			fileName: medias.fileName,
		})
		.from(medias)
		.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
		.leftJoin(
			imageEmbeddings,
			and(
				eq(imageEmbeddings.mediaId, medias.id),
				eq(imageEmbeddings.model, EMBEDDING_GEMMA_MODEL),
				eq(imageEmbeddings.version, EMBEDDING_GEMMA_VERSION),
			),
		)
		.where(
			and(
				inArray(medias.mediaType, ["image", "video"]),
				eq(mediaSources.type, "local"),
				input.mediaSourceId
					? eq(medias.mediaSourceId, input.mediaSourceId)
					: undefined,
				cursor ? gt(medias.id, cursor) : undefined,
				input.force
					? undefined
					: or(
							isNull(imageEmbeddings.id),
							sql`${imageEmbeddings.mediaModifiedAt} <> date_trunc('milliseconds', ${medias.modifiedAt})`,
						),
			),
		)
		.orderBy(asc(medias.id));
}

export async function countEmbeddingTargets(
	input: z.infer<typeof batchCcipExtractionRequestSchema>,
): Promise<number> {
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(targetQuery(input).as("targets"));
	return Number(row?.count ?? 0);
}

/** One snapshot fixes the target list even when media are added or updated during indexing. */
export async function queueEmbeddingBatch(
	input: z.infer<typeof batchCcipExtractionRequestSchema>,
) {
	return db.transaction(async (tx) => {
		const [parent] = await tx
			.insert(jobs)
			.values({
				type: "batch_embedding_parent",
				mediaSourceId: input.mediaSourceId,
				status: "in_progress",
				payload: { total: 0, processed: 0, failed: 0 },
			})
			.returning();
		const matches = targetQuery(input);
		await tx.execute(sql`
			WITH target_rows AS (
				INSERT INTO active_runs (type, parent_id, source_id, status, payload)
				SELECT 'import_batch_target', ${parent.id}::uuid, m.source_id, 'in_progress',
					jsonb_build_object('mediaId', m.id, 'label', m.file_name)
				FROM (${matches}) m RETURNING id, source_id, payload
			)
			INSERT INTO active_runs (type, parent_id, source_id, payload)
			SELECT 'extract_embedding_vector', id, source_id, jsonb_build_object(
				'mediaId',payload->>'mediaId','force',${input.force}::boolean,
				'importTargetId',id,'importBatchId',${parent.id}::uuid
			) FROM target_rows
		`);
		const [count] = await tx
			.select({ total: sql<number>`count(*)::int` })
			.from(jobs)
			.where(eq(jobs.parentId, parent.id));
		const total = count.total;
		await tx
			.update(jobs)
			.set({
				payload: { total, processed: 0, failed: 0 },
				status: total ? "in_progress" : "completed",
				finishedAt: total ? null : new Date(),
			})
			.where(eq(jobs.id, parent.id));
		return { id: parent.id, total };
	});
}

export async function processEmbeddingBatchJob(
	job: Job,
	signal?: AbortSignal,
): Promise<void> {
	const startedAt = performance.now();
	const payload = batchPayloadSchema.parse(job.payload);
	const service = getEmbeddingSearchService();
	const repository = services.getJobRepository();
	const total = payload.total || (await countEmbeddingTargets(payload));
	let { processed, failed, cursor } = payload;
	// Legacy batches resume from a cursor. Commit each vector with that cursor
	// so a recovered worker never skips a missing vector or repeats a committed one.
	const persist = async (output?: JobOutput) => {
		const expired = new Error("Embedding checkpoint lost ownership");
		try {
			await db.transaction(async (tx) => {
				if (output?.write)
					try {
						await output.write(
							tx,
							createJobRepository(() => tx),
						);
					} catch (error) {
						throw new JobOutputError(error);
					}
				const updated = await tx
					.update(jobs)
					.set({
						payload: { ...payload, cursor, processed, failed, total },
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(jobs.id, job.id),
							eq(jobs.attemptCount, job.attemptCount ?? 0),
							activeClaim(job.claimToken),
							isNull(jobs.cancelRequestedAt),
							eq(jobs.status, "in_progress"),
						),
					)
					.returning();
				if (!updated.length) throw expired;
			});
		} catch (error) {
			if (error === expired) return false;
			throw error;
		}
		RealtimeEventBus.publishJob("job-progress", {
			jobId: job.id,
			processed,
			total,
		});
		return true;
	};
	if (!(await persist())) return;
	logger.info(
		{
			jobId: job.id,
			mediaSourceId: payload.mediaSourceId,
			force: payload.force,
			processed,
			failed,
			total,
		},
		"EmbeddingGemma 2 batch started",
	);
	while (true) {
		const rows = await targetQuery(payload, cursor).limit(100);
		if (rows.length === 0) break;
		for (const row of rows) {
			signal?.throwIfAborted();
			const currentJob = await repository.findById(job.id);
			if (
				!currentJob ||
				currentJob.cancelRequestedAt ||
				currentJob.status === "cancelled" ||
				currentJob.claimToken !== job.claimToken ||
				currentJob.attemptCount !== job.attemptCount
			) {
				logger.info(
					{ jobId: job.id, processed, failed, total },
					"EmbeddingGemma 2 batch interrupted",
				);
				return;
			}
			const extractionStartedAt = performance.now();
			const output: JobOutput = {};
			try {
				await service.extract(row.mediaSourceId, row.id, payload.force, {
					id: job.id,
					attemptCount: job.attemptCount ?? 0,
					claimToken: job.claimToken,
					mediaStamps: new Map([[row.id, row.stamp]]),
					mediaSourceId: row.mediaSourceId,
					output,
				});
				processed += 1;
			} catch (error) {
				output.write = undefined;
				failed += 1;
				logger.error(
					{ err: error, jobId: job.id, mediaId: row.id },
					"EmbeddingGemma 2 extraction failed",
				);
			}
			cursor = row.id;
			try {
				if (!(await persist(output))) return;
			} catch (error) {
				// Only a rejected vector write is known to have rolled back. Never
				// advance the cursor after an ambiguous transaction/commit failure.
				if (!(error instanceof JobOutputError)) throw error;
				processed--;
				failed++;
				logger.error(
					{ err: error.cause, jobId: job.id, mediaId: row.id },
					"Embedding vector write failed",
				);
				if (!(await persist())) return;
			}
			logger.info(
				{
					jobId: job.id,
					mediaSourceId: row.mediaSourceId,
					mediaId: row.id,
					processed,
					failed,
					total,
					durationMs: Math.round(performance.now() - extractionStartedAt),
				},
				"EmbeddingGemma 2 batch progress",
			);
		}
	}
	if (failed > 0) {
		logger.error(
			{
				jobId: job.id,
				processed,
				failed,
				total,
				durationMs: Math.round(performance.now() - startedAt),
			},
			"EmbeddingGemma 2 batch failed",
		);
		// A user retry must revisit failed media; successful current vectors are skipped.
		await repository.update(
			job.id,
			{
				payload: { force: payload.force, mediaSourceId: payload.mediaSourceId },
			},
			job.attemptCount ?? 0,
			job.claimToken,
		);
		throw new Error(`${failed} EmbeddingGemma 2 extraction(s) failed`);
	}
	logger.info(
		{
			jobId: job.id,
			mediaSourceId: payload.mediaSourceId,
			processed,
			failed,
			total,
			durationMs: Math.round(performance.now() - startedAt),
		},
		"EmbeddingGemma 2 indexing completed",
	);
}

export async function processEmbeddingExtractionJob(
	job: Job,
	output?: JobOutput,
): Promise<void> {
	const input = embeddingExtractionPayloadSchema.parse(job.payload);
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
