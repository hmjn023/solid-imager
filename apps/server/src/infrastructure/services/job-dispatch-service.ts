import { isRecord } from "@solid-imager/core/utils";
import { workerJobSchema } from "~/infrastructure/jobs/job-payloads";
import type { DeferredActions } from "@solid-imager/application/media";
import type { Job, JobOutput } from "@solid-imager/core/jobs";
import { RealtimeEventBus } from "~/infrastructure/events/realtime-event-bus";
import {
	processAutoTaggingJob,
	processBulkTaggingDispatchJob,
} from "~/infrastructure/jobs/tagging-jobs";
import { logger } from "~/infrastructure/logger";
import { services } from "~/infrastructure/service-registry";
import {
	processSourceExportJob,
	processSourceRestoreJob,
} from "~/infrastructure/services/source-transfer-job-service";

import { mediaDeletionEffects } from "./media-deletion-effects";

/** Thumbnail operations injected into job dispatch to avoid a direct module dependency. */
export type ThumbnailJobHandlers = {
	processThumbnailGenerationJob: (
		job: Job,
		output?: JobOutput,
	) => Promise<void>;
};

let thumbnailJobHandlers: ThumbnailJobHandlers | undefined;

/** Registers the thumbnail handlers required before thumbnail jobs or deletions run. */
export function configureThumbnailJobHandlers(
	handlers: ThumbnailJobHandlers,
): void {
	thumbnailJobHandlers = handlers;
}

function getThumbnailJobHandlers(): ThumbnailJobHandlers {
	if (!thumbnailJobHandlers) {
		throw new Error("Thumbnail job handlers have not been configured.");
	}
	return thumbnailJobHandlers;
}

/** Dispatches a job to its type-specific handler; most types require a media source ID. */
export async function processJob(
	job: Job,
	signal?: AbortSignal,
	output?: JobOutput,
) {
	signal?.throwIfAborted();
	const parsed = workerJobSchema.safeParse(job);
	if (!parsed.success) {
		const issues = parsed.error.issues;
		if (issues.some((issue) => issue.path[0] === "type"))
			throw new Error("Unsupported job type");
		if (issues.some((issue) => issue.path[0] === "mediaSourceId"))
			throw new Error(`Job ${job.id} missing mediaSourceId or invalid source`);
		throw parsed.error;
	}
	switch (parsed.data.type) {
		case "tag_dictionary_refresh": {
			const { processTagDictionaryRefresh } =
				await import("./tag-dictionary-service");
			return processTagDictionaryRefresh(job);
		}
		case "character_clustering": {
			const { processCharacterClusteringJob } =
				await import("./character-clustering-job-service");
			return processCharacterClusteringJob(job, services.getJobRepository());
		}
		case "processMedia": {
			const { MediaProcessingService } =
				await import("~/infrastructure/services/media-processing-service");
			if (output && job.mediaSourceId) {
				const { prepareMediaGuard } = await import("../jobs/media-guard");
				const guard = await prepareMediaGuard(
					job.mediaSourceId,
					parsed.data.payload.mediaId,
					undefined,
					isRecord(job.payload) ? job.payload.workRevision : undefined,
				);
				await MediaProcessingService.executeProcessMediaJob(job, output);
				const save = output.write;
				output.write = async (tx, queue) => {
					await guard(tx);
					await save?.(tx, queue);
				};
			} else await MediaProcessingService.executeProcessMediaJob(job);
			return;
		}
		case "import_upload":
		case "import_register": {
			const { replayImportSubmission } =
				await import("./import-submission-retry");
			return replayImportSubmission(job);
		}
		case "downloadImage": {
			const { processDownloadJob } =
				await import("~/infrastructure/jobs/download-jobs");
			await processDownloadJob(job);
			return;
		}
		case "region_tagging": {
			if (!parsed.data.mediaSourceId) throw new Error("Region source required");
			if (!output) throw new Error("Claimed output required");
			const { prepareRegionTags } = await import("../jobs/region-tagging");
			await prepareRegionTags(
				parsed.data.payload,
				parsed.data.mediaSourceId,
				output,
			);
			return;
		}
		case "auto_tagging": {
			await processAutoTaggingJob(job, output);
			return;
		}
		case "extract_embedding_vector": {
			const { processEmbeddingExtractionJob } =
				await import("~/infrastructure/jobs/embedding-jobs");
			await processEmbeddingExtractionJob(job, output);
			return;
		}
		case "extract_embedding_batch": {
			const { processEmbeddingBatchJob } =
				await import("~/infrastructure/jobs/embedding-jobs");
			await processEmbeddingBatchJob(job, signal);
			return;
		}
		case "extract_ccip_vector": {
			const { processCcipExtractionJob } =
				await import("~/infrastructure/jobs/ccip-jobs");
			await processCcipExtractionJob(job, output);
			return;
		}
		case "bulk_tagging_dispatch": {
			await processBulkTaggingDispatchJob(job, output);
			return;
		}
		case "batch_ccip_dispatch": {
			const { processBatchCcipDispatchJob } =
				await import("~/infrastructure/jobs/ccip-jobs");
			await processBatchCcipDispatchJob(job, signal, output);
			return;
		}
		case "generate_thumbnail": {
			if (output)
				await getThumbnailJobHandlers().processThumbnailGenerationJob(
					job,
					output,
				);
			else await getThumbnailJobHandlers().processThumbnailGenerationJob(job);
			return;
		}
		case "source_export": {
			await processSourceExportJob(job, output);
			return;
		}
		case "source_restore": {
			return processSourceRestoreJob(job);
		}
		default: {
			parsed.data satisfies never;
			throw new Error("Unsupported job type");
		}
	}
}

async function dispatchDeferredJobs(groups: DeferredActions["jobs"]) {
	if (groups.length === 0) return;
	const pending = groups.flatMap((group) =>
		group.jobs.map((job) => ({
			type: job.type,
			mediaSourceId: group.mediaSourceId,
			payload: {
				...(job.payload && typeof job.payload === "object" ? job.payload : {}),
				mediaId: job.mediaId,
				sourcePath: job.sourcePath,
			},
		})),
	);
	if (!pending.length) return;
	const repo = services.getJobRepository();
	const remaining = [];
	for (const job of pending) {
		if (
			job.type === "processMedia" &&
			job.payload.mediaId &&
			repo.requestMediaProcessing
		)
			await repo.requestMediaProcessing(job.mediaSourceId, job.payload.mediaId);
		else remaining.push(job);
	}
	if (remaining.length) await repo.enqueueMany(remaining);
}

/** Runs post-commit work so job or cleanup errors cannot suppress notifications. */
export async function executeDeferredActions(actions: DeferredActions) {
	try {
		await dispatchDeferredJobs(actions.jobs);
	} catch (err) {
		logger.error({ err }, "Unable to queue processing for committed media");
		throw err;
	} finally {
		try {
			if (actions.mediaDeletion) {
				await mediaDeletionEffects.execute(actions.mediaDeletion);
			}
		} finally {
			for (const item of actions.sourceEvents) {
				try {
					RealtimeEventBus.publishSourceCommand(item.mediaSourceId, item);
				} catch (err) {
					logger.warn(
						{ err, mediaSourceId: item.mediaSourceId, event: item.event },
						"Deferred observer failed after committed media operation",
					);
				}
			}
		}
	}
}
