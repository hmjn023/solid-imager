import { batchedWrite } from "@solid-imager/core/jobs";
import type { CcipVectorRecord } from "@solid-imager/application/ccip";
import type { TaggingResponse } from "@solid-imager/core/tagging";
import { createHash } from "node:crypto";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { AppConfig } from "@solid-imager/core/config";
import type { RunAdmission, JobOutput } from "@solid-imager/core/jobs";
import { CCIP_MODEL, CCIP_EMBEDDING_VERSION } from "@solid-imager/core/search";
import {
	mediaTaskSchema,
	type MediaTaskKind,
	type MediaTask,
	type MediaProcessingClaim,
} from "@solid-imager/core/processing";
import { isRecord } from "@solid-imager/core/utils";
import { requireJobTransaction } from "@solid-imager/db";
import { CCIP_VECTOR_DIMENSIONS } from "@solid-imager/db/schema";
import { getExecutor, withJobExecutor } from "../db/executor";
import {
	MediaProcessingRepository as states,
	JobRepository,
	MediaRepository,
	TagRepository,
} from "../db/repositories";
import { services } from "../service-registry";
import { logger } from "../logger";
import { notifySource } from "../events/state-notifications";
import { MediaConfigurationChangedError, transient } from "./job-retry";

export function mediaTask(kind: MediaTaskKind, config: AppConfig): MediaTask {
	const { storage, ai } = config;
	const schemaVersion = 1;
	if (kind === "metadata")
		return { kind, schemaVersion, ...config.media.tagExtraction.comfyui };
	if (kind === "thumbnail")
		return {
			kind,
			schemaVersion,
			directory: storage.thumbnailDir,
			size: storage.thumbnailSize,
			quality: storage.thumbnailQuality,
		};
	// A remote endpoint can serve a different model. Never persist URLs containing credentials.
	const modelRevision = createHash("sha256")
		.update(JSON.stringify([1, ai.baseUrl]))
		.digest("hex");
	const model = {
		modelRevision,
		provider: ai.provider,
		device: ai.device ?? null,
	};
	return kind === "ccip"
		? {
				kind,
				schemaVersion,
				...model,
				model: CCIP_MODEL,
				embeddingVersion: CCIP_EMBEDDING_VERSION,
				dimensions: CCIP_VECTOR_DIMENSIONS,
			}
		: { kind, schemaVersion, ...model, model: "pixai", threshold: null };
}
export const requestMediaProcessing: NonNullable<
	RunAdmission["requestMediaProcessing"]
> = async (sourceId, mediaId, options = {}, transaction) => {
	const config = services.getConfigService().getConfig();
	const schedule = async (tx: ReturnType<typeof requireJobTransaction>) => {
		const request = async (kind: MediaTaskKind) => {
			const state = await states.request(
				mediaId,
				mediaTask(kind, config),
				tx,
				options.refresh && !options.repairOnly && !options.thumbnailOnly
					? "source-change"
					: options.refresh,
			);
			if (state.input.sourceId !== sourceId.toLowerCase())
				throw new Error("Media not found in source");
			return state.input;
		};
		if (options.thumbnailOnly) {
			await request("thumbnail");
			return;
		}
		const input = options.skipMetadataExtraction
			? undefined
			: await request("metadata");
		const thumbnail = options.skipThumbnailGeneration
			? undefined
			: await request("thumbnail");
		if (options.repairOnly) return;
		const type = (input ?? thumbnail)?.mediaType;
		if (type !== "image" && type !== "video") return;
		if (config.jobs.enableAutoTagging && input) await request("tagging");
		if (config.jobs.enableAutoCcipExtraction) await request("ccip");
		if (config.jobs.enableAutoEmbeddingExtraction)
			await withJobExecutor(tx, () =>
				JobRepository.createIfUnique({
					type: "extract_embedding_vector",
					mediaSourceId: sourceId,
					payload: options.refresh ? { mediaId, force: true } : { mediaId },
				}),
			);
	};
	if (transaction !== undefined)
		await schedule(requireJobTransaction(transaction));
	else await getExecutor().transaction(schedule);
};

const saveCcip = batchedWrite<CcipVectorRecord>(async (tx, records) => {
	const { PostgresCcipVectorStore } =
		await import("../ai/postgres-ccip-vector-store");
	await new PostgresCcipVectorStore(requireJobTransaction(tx)).upsertMany(
		records,
	);
});

export async function prepare(
	claim: MediaProcessingClaim,
	output: JobOutput,
	onTags?: (response: TaggingResponse) => void,
	force = true,
) {
	const { mediaId, sourceId, task, sourcePath, filePath } = claim.input;
	const service = services.getConfigService();
	const generation = service.aiGeneration;
	const verifyInference = () => {
		if (
			generation !== service.aiGeneration ||
			!isDeepStrictEqual(
				mediaTaskSchema.assert(mediaTask(task.kind, service.getConfig())),
				task,
			)
		)
			throw new MediaConfigurationChangedError(
				"Inference configuration changed",
			);
	};
	switch (task.kind) {
		case "metadata": {
			const metadata = await services
				.getImageProcessor()
				.extractMetadata(path.join(sourcePath, filePath), true);
			output.write = async (tx) => {
				await MediaRepository.upsertGenerationInfo(
					mediaId,
					typeof metadata.prompt === "object" && metadata.prompt !== null
						? JSON.stringify(metadata.prompt)
						: typeof metadata.prompt === "string"
							? metadata.prompt
							: null,
					isRecord(metadata.workflow) ? metadata.workflow : null,
					tx,
				);
				if (metadata.tags.length)
					await TagRepository.addTagsToMedia(
						mediaId,
						metadata.tags,
						"comfyui_workflow",
						tx,
					);
			};
			break;
		}
		case "tagging": {
			const { taggingService } = await import("../services/tagging-service");
			const tags = await taggingService.getTagsForMedia(sourceId, mediaId, {
				skipCache: force,
				output,
			});
			verifyInference();
			if (tags) {
				onTags?.(tags);
				if (!output.write && (!force || claim.input.mediaType === "audio"))
					output.write = async () => {};
			}
			break;
		}
		case "ccip": {
			const { ccipVectorService } =
				await import("../services/ccip-vector-service");

			const record = await ccipVectorService.computeRecord(
				sourceId,
				mediaId,
				force,
			);
			verifyInference();
			if (!record) {
				output.write = async () => {};
				break;
			}
			output.write = (tx, queue) =>
				saveCcip(requireJobTransaction(tx), record, queue);
			break;
		}
		case "thumbnail": {
			const { stageThumbnails } = await import("./thumbnails");
			const staged = await stageThumbnails(
				path.join(sourcePath, filePath),
				sourceId,
				mediaId,
				claim.claimToken,
			);
			output.write = (tx) => staged.publish(requireJobTransaction(tx));
			output.afterCommit = () =>
				notifySource(sourceId, "thumbnail-generated", {
					mediaId,
					timestamp: new Date().toISOString(),
				});
			return staged.cleanup;
		}
	}
}

export async function runMediaTask(
	claim: MediaProcessingClaim,
	onTags?: (response: TaggingResponse) => void,
) {
	const { mediaId, task } = claim.input;
	const heartbeat = setInterval(
		() =>
			void states
				.heartbeat(claim)
				.catch((err) =>
					logger.error({ err, mediaId }, "Media heartbeat failed"),
				),
		300000,
	);
	const output: JobOutput = {};
	let cleanup;
	try {
		const current = () =>
			mediaTask(task.kind, services.getConfigService().getConfig());
		const matches = () =>
			isDeepStrictEqual(mediaTaskSchema.assert(current()), task);
		if (matches()) cleanup = await prepare(claim, output, onTags);
		if (!matches()) {
			await states.replaceClaim(claim, current());
			return;
		}
		const write = output.write;
		if (!write) throw new Error("Media processing produced no output");
		const committed = await states.complete(claim, async (tx) => {
			if (!matches()) throw new ConfigChanged();
			await write(tx, JobRepository);
			if (!matches()) throw new ConfigChanged();
		});
		if (committed) {
			try {
				output.afterCommit?.();
			} catch (err) {
				logger.warn(
					{ err, mediaId },
					"Failed to notify committed media output",
				);
			}
		}
	} catch (error) {
		if (error instanceof ConfigChanged)
			await states.replaceClaim(
				claim,
				mediaTask(task.kind, services.getConfigService().getConfig()),
			);
		else {
			logger.warn(
				{ err: error, mediaId, kind: task.kind },
				"Media processing failed",
			);
			await states.fail(
				claim,
				error instanceof Error ? error.message : String(error),
				transient(error),
			);
		}
	} finally {
		clearInterval(heartbeat);
		await cleanup?.();
	}
}
class ConfigChanged extends Error {}
export const mediaTasks = {
	nextRegion: async (
		kind: import("@solid-imager/core/processing").RegionVectorKind,
		limit: number,
	) => (await import("./region-vectors")).nextRegionVector(kind, limit),
	hasRegions: async () =>
		(await import("./region-vectors")).hasDueRegionVectors(),
	hasDue: () => states.hasDue(),
	claim: (kinds: MediaTaskKind[], limit?: number) => states.claim(kinds, limit),
	recoverExpired: async (limit: number) => {
		const { recoverRegionVectors } = await import("@solid-imager/db");
		return (
			(await states.recoverExpired(limit)) +
			(await recoverRegionVectors(getExecutor(), limit))
		);
	},
	run: runMediaTask,
};

export async function requestCcip(
	sourceId: string,
	mediaId: string,
	force: boolean,
) {
	const task = mediaTask("ccip", services.getConfigService().getConfig());
	await getExecutor().transaction(async (tx) => {
		const state = await states.request(mediaId.toLowerCase(), task, tx, force);
		if (
			state.input.sourceId !== sourceId.toLowerCase() ||
			!["image", "video"].includes(state.input.mediaType)
		)
			throw new Error("Visual media not found in source");
		if (state.status === "failed") {
			if (state.ticketId) throw new Error("Retry this task from its parent");
			const retried = await withJobExecutor(tx, () =>
				states.retry(state.input.mediaId, "ccip", state.requestedRevision),
			);
			if (!retried) throw new Error("CCIP request changed");
		}
	});
}

// Detail views and video inference need a result before returning. Claim only
// their own media and join an already running attempt through its persisted state.
export async function ensureMediaOutput(
	sourceId: string,
	mediaId: string,
	kind: "thumbnail" | "metadata" | "tagging",
	refresh = kind !== "tagging",
) {
	const config = services.getConfigService().getConfig();
	const request = (force: boolean) =>
		getExecutor().transaction(async (tx) => {
			const row = await states.request(
				mediaId,
				mediaTask(kind, config),
				tx,
				force,
			);
			if (row.input.sourceId !== sourceId.toLowerCase())
				throw new Error("Media not found in source");
			return row;
		});
	let input = await request(refresh);
	if (
		kind === "tagging" &&
		(input.status === "ready" || input.status === "failed")
	) {
		if (input.status === "ready") {
			const { taggingService } = await import("../services/tagging-service");
			const cached = await taggingService.getTagsForMedia(
				input.input.sourceId,
				input.input.mediaId,
				{ cacheOnly: true },
			);
			if (cached) return cached;
		}
		input = await request(true);
	}
	const deadline = Date.now() + 30000;
	let row = input;
	let tags: TaggingResponse | undefined;
	while (row.status !== "ready") {
		if (
			row.status === "failed" ||
			row.requestedRevision !== input.requestedRevision
		)
			throw new Error("Media output unavailable");
		if (Date.now() > deadline)
			throw Object.assign(new Error("Timed out waiting for media output"), {
				code: "ETIMEDOUT",
			});
		const claim =
			row.status === "pending" && !row.ticketId
				? await states.claim(
						[kind],
						// Reserve one extra slot for video inference alongside background repair.
						kind === "thumbnail"
							? 2
							: kind === "metadata"
								? config.jobs.concurrency
								: config.jobs.aiConcurrency,
						mediaId,
					)
				: null;
		if (claim)
			await runMediaTask(claim, (value) => {
				tags = value;
			});
		else await new Promise((resolve) => setTimeout(resolve, 150));
		const current = (await states.list(mediaId)).find(
			(item) => item.input.task.kind === kind,
		);
		if (!current || current.requestedRevision !== input.requestedRevision)
			throw new Error("Media input changed");
		row = current;
	}
	return tags;
}
