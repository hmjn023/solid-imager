import "@solid-imager/core/ark-config";
import { type } from "arktype";
import type { processMediaTicket } from "../jobs/media-tickets";
import { isRecord } from "@solid-imager/core/utils";
import { workerJobSchema } from "../jobs/job-payloads";
import type { DeferredActions } from "@solid-imager/application/media";
import type { Job, JobOutput } from "@solid-imager/core/jobs";
import { RealtimeEventBus } from "../events/realtime-event-bus";
import {
	processAutoTaggingJob,
	processBulkTaggingDispatchJob,
} from "../jobs/tagging-jobs";
import { logger } from "../logger";
import { services } from "../service-registry";
import {
	processSourceExportJob,
	processSourceRestoreJob,
} from "./source-transfer-job-service";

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
	runTicket?: typeof processMediaTicket,
) {
	signal?.throwIfAborted();
	const parsed = workerJobSchema(job);
	if (parsed instanceof type.errors) {
		const issues = parsed.issues;
		if (issues.some((issue) => issue.path?.[0] === "type"))
			throw new Error("Unsupported job type");
		if (issues.some((issue) => issue.path?.[0] === "mediaSourceId"))
			throw new Error(`Job ${job.id} missing mediaSourceId or invalid source`);
		parsed.throw();
		throw new Error(parsed.summary);
	}
	if (
		output &&
		runTicket &&
		"mediaPlan" in parsed &&
		parsed.mediaPlan &&
		(await runTicket(job, output, parsed.mediaPlan, signal))
	)
		return;
	return parsed.execute({
		async refreshDictionary() {
			const { processTagDictionaryRefresh } =
				await import("./tag-dictionary-service");
			return processTagDictionaryRefresh(job);
		},
		async clusterCharacters() {
			const { processCharacterClusteringJob } =
				await import("./character-clustering-job-service");
			return processCharacterClusteringJob(job, services.getJobRepository());
		},
		async prepareMedia(mediaId: string) {
			const { MediaProcessingService } =
				await import("./media-processing-service");
			if (output && job.mediaSourceId) {
				const { prepareMediaGuard } = await import("../jobs/media-guard");
				const guard = await prepareMediaGuard(
					job.mediaSourceId,
					mediaId,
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
		},
		async submitImport() {
			const { replayImportSubmission } =
				await import("./import-submission-retry");
			return replayImportSubmission(job);
		},
		async download() {
			const { processDownloadJob } = await import("../jobs/download-jobs");
			await processDownloadJob(job);
			return;
		},
		async detectRegions(mediaId, sourceId) {
			if (!output) throw new Error("Claimed output required");
			const { prepareRegionDetection } =
				await import("../jobs/region-detection");
			await prepareRegionDetection(mediaId, sourceId, output);
		},
		async tagRegion(payload, sourceId) {
			if (!output) throw new Error("Claimed output required");
			const { prepareRegionTags } = await import("../jobs/region-tagging");
			await prepareRegionTags(payload, sourceId, output);
		},
		async tag() {
			await processAutoTaggingJob(job, output);
			return;
		},
		async embed() {
			const { processEmbeddingExtractionJob } =
				await import("../jobs/embedding-jobs");
			await processEmbeddingExtractionJob(job, output);
			return;
		},
		async embedBatch() {
			const { processEmbeddingBatchJob } =
				await import("../jobs/embedding-jobs");
			await processEmbeddingBatchJob(job, signal);
			return;
		},
		async extractCcip() {
			const { processCcipExtractionJob } = await import("../jobs/ccip-jobs");
			await processCcipExtractionJob(job, output);
			return;
		},
		async dispatchTags() {
			await processBulkTaggingDispatchJob(job, output);
			return;
		},
		async dispatchCcip() {
			const { processBatchCcipDispatchJob } = await import("../jobs/ccip-jobs");
			await processBatchCcipDispatchJob(job, signal, output);
			return;
		},
		async thumbnail() {
			if (output)
				await getThumbnailJobHandlers().processThumbnailGenerationJob(
					job,
					output,
				);
			else await getThumbnailJobHandlers().processThumbnailGenerationJob(job);
			return;
		},
		async exportSource() {
			await processSourceExportJob(job, output);
			return;
		},
		async restoreSource() {
			return processSourceRestoreJob(job);
		},
	});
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
