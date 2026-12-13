import { insertDispatchPage } from "./claim-guard";
import {
	extractionPayloadSchema,
	batchCcipDispatchPayloadSchema,
} from "~/infrastructure/jobs/job-payloads";
import { shouldRetryJob } from "./job-retry";
import { getErrorMessage } from "@solid-imager/core/utils";
import {
	type CcipVectorMetadata,
	CCIP_EMBEDDING_VERSION,
	CCIP_MODEL,
} from "@solid-imager/application/ccip";
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "~/infrastructure/db";
import {
	readImportBatch,
	type JobOutput,
	type Job,
} from "@solid-imager/core/jobs";
import {
	jobs,
	mediaSources,
	medias,
	type NewJob,
} from "~/infrastructure/db/schema";
import { notifyJob } from "~/infrastructure/events/state-notifications";
import { logger } from "~/infrastructure/logger";
import { services } from "~/infrastructure/service-registry";
import { ccipVectorService } from "~/infrastructure/services/ccip-vector-service";

const dispatchedChildPayloadSchema = z.union([
	z.object({ mediaId: z.uuid() }),
	z.object({ mediaIds: z.array(z.uuid()) }),
]);

const EXTRACTION_JOB_BATCH_SIZE = 25;
const CHILD_INSERT_CHUNK = 500;

function extractDispatchedMediaIds(payload: unknown): string[] {
	let normalizedPayload = payload;
	if (typeof normalizedPayload === "string") {
		try {
			normalizedPayload = JSON.parse(normalizedPayload);
		} catch {
			return [];
		}
	}

	const parsedPayload =
		dispatchedChildPayloadSchema.safeParse(normalizedPayload);
	if (!parsedPayload.success) {
		return [];
	}

	return "mediaId" in parsedPayload.data
		? [parsedPayload.data.mediaId]
		: parsedPayload.data.mediaIds;
}

async function finalizeBatchParent(
	parentId: string,
	progress: { processed: number; failed: number; total: number },
): Promise<void> {
	const jobRepo = services.getJobRepository();
	const status = await jobRepo.finishBatch(parentId);
	if (!status) return;
	if (status === "failed") {
		notifyJob("job-failed", {
			jobId: parentId,
			error: `${progress.failed} batch item(s) failed`,
		});
	} else if (status === "completed") {
		notifyJob("job-completed", {
			jobId: parentId,
			message: "Batch completed",
		});
	}
}

/** Queues CCIP extraction in chunks and sets the parent total to the number of distinct media IDs, including previously dispatched items on resume. */
export async function processBatchCcipDispatchJob(
	job: Job,
	signal?: AbortSignal,
	output?: JobOutput,
): Promise<void> {
	const payload = batchCcipDispatchPayloadSchema.parse(job.payload);
	const force = payload.force ?? false;
	const batchSize = payload.batchSize ?? 1000;
	const mediaSourceId = payload.mediaSourceId;
	const parentId = job.parentId;
	if (!parentId) {
		throw new Error("batch_ccip_dispatch requires parentId");
	}

	logger.info(
		{ jobId: job.id, parentId, mediaSourceId, force, batchSize },
		"Starting batch CCIP dispatch job",
	);

	// Resume support only needs the media IDs already dispatched for this
	// parent. Loading them once avoids re-scanning the entire jobs table for
	// every 1,000-media page, which becomes very expensive for large batches.
	const existingChildren = await db
		.select({ payload: jobs.payload })
		.from(jobs)
		.where(
			and(eq(jobs.parentId, parentId), eq(jobs.type, "extract_ccip_vector")),
		);
	const dispatchedMediaIds = new Set(
		existingChildren.flatMap(({ payload }) =>
			extractDispatchedMediaIds(payload),
		),
	);

	const baseWhere = and(
		inArray(medias.mediaType, ["image", "video"]),
		eq(mediaSources.type, "local"),
		mediaSourceId ? eq(medias.mediaSourceId, mediaSourceId) : undefined,
	);

	let lastSeenId: string | null = null;
	let dispatchedCount = 0;

	while (true) {
		signal?.throwIfAborted();
		const rows = await db
			.select({
				id: medias.id,
				mediaSourceId: medias.mediaSourceId,
				modifiedAt: medias.modifiedAt,
			})
			.from(medias)
			.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
			.where(and(baseWhere, lastSeenId ? gt(medias.id, lastSeenId) : undefined))
			.orderBy(asc(medias.id))
			.limit(batchSize);

		if (rows.length === 0) {
			if (dispatchedCount === 0) {
				logger.info(
					{ jobId: job.id, parentId, mediaSourceId, force },
					"No matching media found for batch CCIP extraction",
				);
			}
			break;
		}

		const mediaIds = rows.map((row) => row.id);
		const existingById = force
			? new Map<string, CcipVectorMetadata>()
			: await ccipVectorService.getMetadataMany(mediaIds);

		const targetRows = rows
			.filter((row) => !dispatchedMediaIds.has(row.id))
			.filter((row) => {
				const record = existingById.get(row.id);
				return (
					!record ||
					record.model !== CCIP_MODEL ||
					record.embeddingVersion !== CCIP_EMBEDDING_VERSION ||
					record.mediaModifiedAt.getTime() !== row.modifiedAt.getTime()
				);
			});

		const rowsBySource = new Map<string, typeof targetRows>();
		for (const row of targetRows) {
			const sourceRows = rowsBySource.get(row.mediaSourceId) ?? [];
			sourceRows.push(row);
			rowsBySource.set(row.mediaSourceId, sourceRows);
		}
		const jobRows: NewJob[] = [];
		for (const [sourceId, sourceRows] of rowsBySource) {
			for (
				let index = 0;
				index < sourceRows.length;
				index += EXTRACTION_JOB_BATCH_SIZE
			) {
				jobRows.push({
					type: "extract_ccip_vector",
					mediaSourceId: sourceId,
					parentId,
					payload: {
						mediaIds: sourceRows
							.slice(index, index + EXTRACTION_JOB_BATCH_SIZE)
							.map((row) => row.id),
						force,
					},
				});
			}
		}
		for (let i = 0; i < jobRows.length; i += CHILD_INSERT_CHUNK) {
			const chunk = jobRows.slice(i, i + CHILD_INSERT_CHUNK);
			signal?.throwIfAborted();
			await insertDispatchPage(job, chunk);
		}
		for (const row of targetRows) {
			dispatchedMediaIds.add(row.id);
		}

		dispatchedCount += targetRows.length;
		lastSeenId = rows[rows.length - 1].id;

		logger.info(
			{
				jobId: job.id,
				parentId,
				dispatchedCount,
			},
			"Batch CCIP dispatch progress",
		);
	}

	const jobRepo = services.getJobRepository();
	// Includes children from earlier dispatch attempts as well as newly inserted pages.
	const total = dispatchedMediaIds.size;
	if (output) {
		output.write = async (_tx, queue) => {
			const progress = await queue.setBatchTotal(parentId, total);
			output.afterCommit = () =>
				notifyJob("job-progress", {
					jobId: parentId,
					processed: progress.processed,
					total: progress.total,
				});
		};
		return;
	}
	const parentPayload = await jobRepo.setBatchTotal(parentId, total);

	if (total === 0) {
		await finalizeBatchParent(parentId, { processed: 0, failed: 0, total: 0 });
	} else {
		notifyJob("job-progress", {
			jobId: parentId,
			processed: parentPayload.processed,
			total,
		});
		if (parentPayload.processed + parentPayload.failed >= total) {
			await finalizeBatchParent(parentId, {
				processed: parentPayload.processed,
				failed: parentPayload.failed,
				total,
			});
		}
	}

	logger.info(
		{ jobId: job.id, parentId, dispatchedCount },
		"Batch CCIP dispatch completed",
	);
}

export async function processCcipExtractionJob(
	job: Job,
	output?: JobOutput,
): Promise<void> {
	const payload = extractionPayloadSchema.parse(job.payload);
	if (!job.mediaSourceId) {
		throw new Error("CCIP extraction job is missing mediaSourceId");
	}
	const mediaIds = payload.mediaIds ?? [payload.mediaId];
	if (mediaIds.length > 1) {
		await processCcipExtractionBatch(job, mediaIds, payload.force, output);
		return;
	}
	try {
		const mediaId = mediaIds[0];
		const result = await ccipVectorService.extract(
			job.mediaSourceId,
			mediaId,
			payload.force,
			{
				id: job.id,
				attemptCount: job.attemptCount ?? 0,
				claimToken: job.claimToken,
				...(output && { output }),
				mediaSourceId: job.mediaSourceId,
			},
		);
		logger.info(
			{
				jobId: job.id,
				parentId: job.parentId,
				mediaSourceId: job.mediaSourceId,
				mediaId,
				force: payload.force,
				skipped: result.skipped,
			},
			"CCIP vector extraction completed",
		);

		await updateParentProgress(job, 1, 0, output);
	} catch (error) {
		logger.error({ err: error, mediaIds }, "CCIP vector extraction failed");
		if (!shouldRetryJob(job, error))
			await updateParentProgress(job, 0, mediaIds.length, output);
		throw error;
	}
}

async function processCcipExtractionBatch(
	job: Job,
	mediaIds: string[],
	force: boolean,
	output?: JobOutput,
): Promise<void> {
	if (!job.mediaSourceId) {
		throw new Error("CCIP extraction job is missing mediaSourceId");
	}
	let results: Awaited<ReturnType<typeof ccipVectorService.extractBatch>>;
	try {
		results = await ccipVectorService.extractBatch(
			job.mediaSourceId,
			mediaIds,
			force,
			1,
			{
				id: job.id,
				attemptCount: job.attemptCount ?? 0,
				claimToken: job.claimToken,
				...(output && { output }),
				mediaSourceId: job.mediaSourceId,
			},
		);
	} catch (error) {
		logger.error(
			{ err: error, mediaIds },
			"CCIP vector extraction batch failed",
		);
		if (!shouldRetryJob(job, error))
			await updateParentProgress(job, 0, mediaIds.length, output);
		throw error;
	}
	const processed = results.filter(
		(result) => result.status === "fulfilled",
	).length;
	const failures = results.filter(
		(result): result is PromiseRejectedResult => result.status === "rejected",
	);

	if (failures.length > 0) {
		const error = new AggregateError(
			failures.map((failure): unknown => failure.reason),
			`${failures.length} of ${mediaIds.length} CCIP extraction(s) failed: ${getErrorMessage(failures[0].reason)}`,
		);
		if (!shouldRetryJob(job, error))
			await updateParentProgress(job, processed, failures.length, output);
		logger.error(
			{ err: error, mediaIds },
			"CCIP vector extraction batch failed",
		);
		throw error;
	}

	await updateParentProgress(job, processed, 0, output);
	logger.info(
		{
			jobId: job.id,
			parentId: job.parentId,
			mediaSourceId: job.mediaSourceId,
			count: mediaIds.length,
			force,
		},
		"CCIP vector extraction batch completed",
	);
}

/** Records the child attempt’s successful and failed media counts and closes the batch once all target media are accounted for. */
async function updateParentProgress(
	job: Job,
	processed: number,
	failed: number,
	output?: JobOutput,
): Promise<void> {
	if (output) {
		if (!readImportBatch(job)) output.progress = { processed, failed };
		return;
	}
	if (!job.parentId || readImportBatch(job)) {
		return;
	}
	const jobRepo = services.getJobRepository();
	const progress = await jobRepo.recordBatchChildOutcome(
		job.parentId,
		job.id,
		job.attemptCount ?? 0,
		processed,
		failed,
		job.claimToken,
	);
	if (!progress || progress.total <= 0) {
		return;
	}
	notifyJob("job-progress", {
		jobId: job.parentId,
		processed: progress.processed,
		total: progress.total,
	});
	if (progress.processed + progress.failed >= progress.total) {
		await finalizeBatchParent(job.parentId, progress);
	}
}
