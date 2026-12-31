import "@solid-imager/core/ark-config";
import { type } from "arktype";

import { workerJobSchema, type MediaTicketPlan } from "../jobs/job-payloads";
import type { DeferredActions } from "@solid-imager/application/media";
import type { Job, JobOutput } from "@solid-imager/core/jobs";
import { RealtimeEventBus } from "../events/realtime-event-bus";

import { logger } from "../logger";
import { services } from "../service-registry";
import {
	processSourceExportJob,
	processSourceRestoreJob,
} from "./source-transfer-job-service";

import { mediaDeletionEffects } from "./media-deletion-effects";

/** Dispatches a job to its type-specific handler; most types require a media source ID. */
export async function processJob(
	job: Job,
	signal: AbortSignal | undefined,
	output: JobOutput,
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
	const ticket = async (plan: MediaTicketPlan) => {
		const { processMediaTicket } = await import("../jobs/media-tickets");
		await processMediaTicket(job, output, plan, signal);
	};
	switch (parsed.type) {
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
			const { mediaId, skipMetadataExtraction = false } = parsed.payload;
			const targets: MediaTicketPlan["targets"] = [];
			if (!skipMetadataExtraction) targets.push({ mediaId, kind: "metadata" });
			targets.push({ mediaId, kind: "thumbnail" });
			return ticket({
				targets,
				force: true,
				ingestion: { skipMetadataExtraction },
			});
		}
		case "import_register":
		case "import_upload": {
			const { replayImportSubmission } =
				await import("./import-submission-retry");
			return replayImportSubmission(job, output);
		}
		case "downloadImage": {
			const { processDownloadJob } = await import("../jobs/download-jobs");
			await processDownloadJob(job, output);
			return;
		}
		case "region_detection": {
			const { prepareRegionDetection } =
				await import("../jobs/region-detection");
			return prepareRegionDetection(
				parsed.payload.mediaId,
				parsed.mediaSourceId,
				output,
			);
		}
		case "region_tagging": {
			const { prepareRegionTags } = await import("../jobs/region-tagging");
			return prepareRegionTags(parsed.payload, parsed.mediaSourceId, output);
		}
		case "auto_tagging": {
			return ticket({
				targets: [{ mediaId: parsed.payload.mediaId, kind: "tagging" }],
				force: parsed.payload.force ?? false,
			});
		}
		case "extract_embedding_vector": {
			const { processEmbeddingExtractionJob } =
				await import("../jobs/embedding-jobs");
			await processEmbeddingExtractionJob(job, output);
			return;
		}
		case "extract_ccip_vector": {
			return ticket({
				targets: [{ mediaId: parsed.payload.mediaId, kind: "ccip" }],
				force: parsed.payload.force,
			});
		}
		case "generate_thumbnail": {
			return ticket({
				targets: [{ mediaId: parsed.payload.mediaId, kind: "thumbnail" }],
				force: true,
			});
		}
		case "source_export": {
			await processSourceExportJob(job, output, signal);
			return;
		}
		case "source_restore": {
			return processSourceRestoreJob(job, output);
		}
		default:
			return parsed satisfies never;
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
