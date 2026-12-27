import { resolveRemoteAiUrl } from "@solid-imager/core/config";
import {
	regionSimilarityStatus,
	similarRegions,
} from "../../services/similar-regions";
import {
	regionSource,
	verifySource,
	saveDetections,
	materialize,
} from "../../services/region-source";
import {
	assertRegion,
	lockRegionSource,
	listRegions,
	changeRegion,
	findRegionTargets,
	searchRegions,
} from "@solid-imager/db";
import {
	cropDetection,
	render,
	segmentLocal,
} from "../../services/region-render";
import { queueRegionTags } from "../../jobs/region-tagging";
import { ResourceConflictError } from "@solid-imager/core/errors";
import { notifyJob } from "../../events/state-notifications";
import { RealtimeEventBus } from "../../events/realtime-event-bus";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { implement, ORPCError } from "@orpc/server";
import { createClient } from "@solid-imager/client";
import { aiContract, appContract } from "@solid-imager/core/contract";
import {
	type DetectAndCropResponse,
	detectAndCropResponseSchema,
} from "@solid-imager/core/tagging";
import { localConnectionSchema } from "@solid-imager/core/sources";

import { findLatestCcipJob } from "@solid-imager/db";
import sharp from "sharp";
import { inferenceLifecycle } from "../../ai/inference-lifecycle";
import { nativeInferenceProcess } from "../../ai/native-inference-process";
import { createNativeInferenceOptions } from "../../ai/inference-options";
import { db } from "../../db";
import { MediaProcessingRepository } from "../../db/repositories";
import { logger } from "../../logger";
import { services } from "../../service-registry";
import { ccipVectorService } from "../../services/ccip-vector-service";
import { taggingService } from "../../services/tagging-service";
import { resolveVideoThumbnail } from "../../services/video-thumbnail";
import {
	embeddingGemmaWorker,
	type EmbeddingGemmaWorker,
} from "../../ai/embedding-gemma-worker";
import {
	countCcipTargets,
	queueFixedBatch,
	countTaggingTargets,
} from "../../services/ai-batch-targets";
import {
	countEmbeddingTargets,
	queueEmbeddingBatch,
} from "../../jobs/embedding-jobs";

// Native detectors and older peers may ignore EXIF. Give them the same
// upright pixels as the editor, retaining the original bytes when possible.
async function withDetectionImage<T>(
	input:
		| Buffer
		| Pick<
				Awaited<ReturnType<typeof regionSource>>,
				"fullPath" | "orientation"
		  >,
	detect: (imagePath: string) => Promise<T>,
) {
	const { orientation, format } = Buffer.isBuffer(input)
		? await sharp(input).metadata()
		: { orientation: input.orientation, format: "png" };
	const image = Buffer.isBuffer(input) ? input : input.fullPath;
	const orient = orientation !== undefined && orientation > 1;
	if (!orient && typeof image === "string") return detect(image);
	const directory = await mkdtemp(path.join(tmpdir(), "crop-"));
	try {
		// ISNetIS selects its decoder by extension. Use the detected format, never the upload name.
		const imagePath = path.join(
			directory,
			orient ? "oriented.png" : `upload.${format}`,
		);
		if (orient) await sharp(image).autoOrient().png().toFile(imagePath);
		else await Bun.write(imagePath, image);
		return await detect(imagePath);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

async function callRemoteCrop(
	remoteUrl: string,
	fileBuffer: Buffer,
	fileName: string,
	transparent: boolean,
	timeoutMs: number,
): Promise<unknown> {
	const file = new File([new Uint8Array(fileBuffer)], fileName);
	const remoteOrpc = createClient(appContract, { url: remoteUrl, timeoutMs });
	// Older peers reject multipart boolean fields. Their default is already opaque.
	return remoteOrpc.ai.detectAndCropCharacters(
		transparent ? { file, transparent } : { file },
	);
}

const os = implement(aiContract);

/** Initial progress is a post-commit hint; its delivery cannot undo batch acceptance. */
function notifyBatchQueued(jobId: string, total?: number): void {
	try {
		RealtimeEventBus.publishJob("job-progress", {
			jobId,
			created: true,
			processed: 0,
			total: total ?? 0,
		});
		if (total === 0) notifyJob("job-completed", { jobId });
	} catch (error) {
		logger.error(
			{ err: error, jobId },
			"Failed to notify committed batch acceptance",
		);
	}
}

async function queueVector(
	type: "extract_ccip_vector" | "extract_embedding_vector",
	input: { mediaSourceId: string; mediaId: string; force?: boolean },
) {
	try {
		return await services.getJobRepository().create({
			type,
			mediaSourceId: input.mediaSourceId,
			payload: { mediaId: input.mediaId, force: input.force },
		});
	} catch (error) {
		if (error instanceof ResourceConflictError)
			throw new ORPCError("CONFLICT", { message: error.message });
		throw error;
	}
}

const startEmbeddingExtraction = os.startEmbeddingExtraction.handler(
	async ({ input }) => {
		const job = await queueVector("extract_embedding_vector", input);
		return {
			success: true,
			message: "EmbeddingGemma 2 extraction queued",
			jobId: job.id,
		};
	},
);

const ccipVectorStatus = os.ccipVectorStatus.handler(async ({ input }) => {
	try {
		const status = await ccipVectorService.getStatus(
			input.mediaSourceId,
			input.mediaId,
		);
		const state = (await MediaProcessingRepository.list(input.mediaId)).find(
			(row) =>
				row.input.sourceId === input.mediaSourceId.toLowerCase() &&
				row.input.task.kind === "ccip",
		);
		if (state?.status === "pending" || state?.status === "in_progress")
			return { status: "processing" as const };
		if (
			state?.status !== "failed" &&
			(status.status === "ready" || status.status === "stale")
		) {
			return status;
		}
		const latestJob = await findLatestCcipJob(
			db,
			input.mediaSourceId,
			input.mediaId,
		);
		if (
			latestJob?.status === "pending" ||
			latestJob?.status === "in_progress"
		) {
			return { status: "processing" as const, jobId: latestJob.id };
		}
		if (
			state?.status === "failed" &&
			(!latestJob ||
				latestJob.status !== "failed" ||
				state.updatedAt >= latestJob.updatedAt)
		)
			return {
				status: "failed" as const,
				error: "CCIP vector extraction failed",
			};
		if (latestJob?.status === "failed") {
			return {
				status: "failed" as const,
				jobId: latestJob.id,
				error: latestJob.error ?? "CCIP vector extraction failed",
			};
		}
		return status;
	} catch (error) {
		const isError = error instanceof Error;
		logger.error(
			{
				errorName: isError ? error.name : typeof error,
				errorMessage: isError ? error.message : String(error),
				errorStack: isError ? error.stack : undefined,
				mediaSourceId: input.mediaSourceId,
				mediaId: input.mediaId,
			},
			"CCIP vector status lookup failed",
		);
		throw error;
	}
});

const startCcipExtraction = os.startCcipExtraction.handler(
	async ({ input }) => {
		if (!input.trackJob) {
			const { requestCcip } = await import("../../jobs/media-tasks");
			await requestCcip(input.mediaSourceId, input.mediaId, input.force);
			return { success: true, message: "CCIP vector extraction queued" };
		}
		const job = await queueVector("extract_ccip_vector", input);
		logger.info(
			{
				jobId: job.id,
				mediaSourceId: input.mediaSourceId,
				mediaId: input.mediaId,
				force: input.force,
			},
			"CCIP vector extraction queued",
		);
		return {
			success: true,
			message: "CCIP vector extraction queued",
			jobId: job.id,
		};
	},
);

export const aiRouter = os.router({
	offload: os.offload.handler(async () => {
		await inferenceLifecycle.offload();
		return {};
	}),
	startEmbeddingExtraction,
	embeddingText: os.embeddingText.handler(async ({ input }) => {
		const worker: { encode: EmbeddingGemmaWorker["encode"] } =
			embeddingGemmaWorker;
		return {
			feature: await worker.encode(
				"text",
				input.text,
				createNativeInferenceOptions(
					services.getConfigService().getConfig().ai,
				),
			),
		};
	}),
	embeddingImage: os.embeddingImage.handler(async ({ input }) => {
		const directory = await mkdtemp(path.join(tmpdir(), "embeddinggemma-"));
		try {
			const filePath = path.join(directory, "image.png");
			await sharp(new Uint8Array(await input.file.arrayBuffer()))
				.png()
				.toFile(filePath);
			const worker: { encode: EmbeddingGemmaWorker["encode"] } =
				embeddingGemmaWorker;
			return {
				feature: await worker.encode(
					"image",
					filePath,
					createNativeInferenceOptions(
						services.getConfigService().getConfig().ai,
					),
				),
			};
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	}),
	scanBatchEmbeddingTargets: os.scanBatchEmbeddingTargets.handler(
		async ({ input }) => ({ count: await countEmbeddingTargets(input) }),
	),
	startBatchEmbeddingExtraction: os.startBatchEmbeddingExtraction.handler(
		async ({ input }) => {
			const job = await queueEmbeddingBatch(input);
			notifyJob("job-progress", {
				jobId: job.id,
				created: true,
				processed: 0,
				total: job.total,
			});
			if (!job.total)
				notifyJob("job-completed", {
					jobId: job.id,
					message: "Batch completed",
				});
			return {
				success: true,
				message: "EmbeddingGemma 2 indexing queued",
				jobId: job.id,
			};
		},
	),
	health: os.health.handler(async () => {
		const config = services.getConfigService().getConfig();
		const mode = config.ai.baseUrl?.trim() ? "remote" : "local";
		const startedAt = performance.now();
		let available = false;

		try {
			available = await services.getAiClient().healthCheck();
		} catch {
			available = false;
		}

		return {
			status: available ? "available" : "unavailable",
			mode,
			latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
			message: available ? null : "AI service is unavailable",
			checkedAt: new Date(),
		};
	}),
	tag: os.tag.handler(async ({ input }) => {
		const startedAt = Date.now();
		const logContext =
			"file" in input
				? {
						inputType: "file",
						fileSize: input.file.size,
					}
				: {
						inputType: "media",
						mediaSourceId: input.mediaSourceId,
						mediaId: input.mediaId,
					};
		logger.info(logContext, "AI tagging started");
		try {
			if ("file" in input) {
				const buffer = await input.file.arrayBuffer();
				const result = await taggingService.getTags(buffer);
				logger.info(
					{ ...logContext, durationMs: Date.now() - startedAt },
					"AI tagging completed",
				);
				return result;
			}

			const { mediaSourceId, mediaId } = input;
			if (!(mediaSourceId && mediaId)) {
				throw new Error("mediaSourceId and mediaId are required");
			}

			const managed = services.getJobRepository().requestMediaProcessing;
			const cached = () =>
				taggingService.getTagsForMedia(
					mediaSourceId.toLowerCase(),
					mediaId.toLowerCase(),
					{ cacheOnly: "completed" },
				);
			const result = managed
				? ((await (
						await import("../../jobs/media-tasks")
					).ensureMediaOutput(mediaSourceId, mediaId, "tagging")) ??
					(await cached()))
				: await taggingService.getTagsForMedia(mediaSourceId, mediaId);
			if (!result) {
				throw new Error("AI tagging is unavailable for this media source");
			}
			logger.info(
				{
					...logContext,
					durationMs: Date.now() - startedAt,
				},
				"AI tagging completed",
			);
			return result;
		} catch (error) {
			logger.error(
				{
					err: error,
					...logContext,
					durationMs: Date.now() - startedAt,
				},
				"AI tagging failed",
			);
			const message = error instanceof Error ? error.message : "Unknown error";
			throw new ORPCError("UNPROCESSABLE_CONTENT", {
				message: `AI tagging failed: ${message}`,
			});
		}
	}),

	tagOppaiOracle: os.tagOppaiOracle.handler(async ({ input }) => {
		const startedAt = Date.now();
		logger.info(
			{ inputType: "file" in input ? "file" : "media" },
			"OppaiOracle tagging started",
		);
		try {
			if ("file" in input) {
				const buffer = await input.file.arrayBuffer();
				const ext = path.extname(input.file.name) || ".png";
				const tmpPath = path.join(
					tmpdir(),
					`oppai-oracle-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`,
				);
				await Bun.write(tmpPath, new Uint8Array(buffer));
				try {
					const result = await services
						.getAiClient()
						.tagImageOppaiOracleByPath(tmpPath);
					logger.info(
						{ durationMs: Date.now() - startedAt },
						"OppaiOracle tagging completed",
					);
					return result;
				} finally {
					await Bun.file(tmpPath)
						.delete()
						.catch(() => {});
				}
			}

			const { mediaSourceId, mediaId } = input;
			if (!(mediaSourceId && mediaId)) {
				throw new Error("mediaSourceId and mediaId are required");
			}

			const media = await services.getMediaRepository().findById(mediaId);
			if (!media || media.mediaSourceId !== mediaSourceId) {
				throw new Error("Media not found in source");
			}
			if (media.mediaType !== "image" && media.mediaType !== "video") {
				throw new Error(
					"OppaiOracle supports images and video thumbnails only",
				);
			}
			const mediaSource = await services
				.getSourceRepository()
				.findById(media.mediaSourceId);
			if (mediaSource?.type !== "local") {
				throw new Error(
					"Only local media sources are supported for OppaiOracle tagging",
				);
			}
			const connection = localConnectionSchema.assert(
				mediaSource.connectionInfo,
			);
			const fullPath =
				media.mediaType === "video"
					? await resolveVideoThumbnail(media)
					: path.join(connection.path, media.filePath);

			const result = await services
				.getAiClient()
				.tagImageOppaiOracleByPath(fullPath);
			logger.info(
				{ durationMs: Date.now() - startedAt },
				"OppaiOracle tagging completed",
			);
			return result;
		} catch (error) {
			logger.error(
				{ err: error, durationMs: Date.now() - startedAt },
				"OppaiOracle tagging failed",
			);
			const message = error instanceof Error ? error.message : "Unknown error";
			throw new ORPCError("UNPROCESSABLE_CONTENT", {
				message: `OppaiOracle tagging failed: ${message}`,
			});
		}
	}),

	ccipFeature: os.ccipFeature.handler(async ({ input }) => {
		if ("file" in input) {
			const buffer = await input.file.arrayBuffer();
			return await taggingService.getCcipFeature(buffer);
		}

		const { mediaSourceId, mediaId } = input;
		if (!(mediaSourceId && mediaId)) {
			throw new Error("mediaSourceId and mediaId are required");
		}

		return await taggingService.getCcipFeatureForMedia(mediaSourceId, mediaId);
	}),

	ccipDifference: os.ccipDifference.handler(
		async ({ input }) =>
			await taggingService.getCcipDifference(input.feature1, input.feature2),
	),

	ccipDistances: os.ccipDistances.handler(async ({ input }) => ({
		distances: await taggingService.getCcipDistances(
			input.feature,
			input.candidates,
		),
	})),

	scanBatchTaggingTargets: os.scanBatchTaggingTargets.handler(
		async ({ input }) => ({ count: await countTaggingTargets(db, input) }),
	),

	startBatchTagging: os.startBatchTagging.handler(async ({ input }) => {
		const { mediaSourceId, force, batchSize } = input;
		const jobRepo = services.getJobRepository();

		const parentJob =
			(await queueFixedBatch(db, { kind: "tagging", mediaSourceId, force })) ??
			(await jobRepo.createBatch(
				{
					type: "bulk_tagging_parent",
					status: "in_progress",
					mediaSourceId,
					payload: {
						total: 0,
						processed: 0,
						failed: 0,
						mediaSourceId,
						force,
					},
				},
				{
					type: "bulk_tagging_dispatch",
					mediaSourceId,
					payload: {
						mediaSourceId,
						force,
						...(batchSize !== undefined ? { batchSize } : {}),
					},
				},
			));
		notifyBatchQueued(
			parentJob.id,
			"total" in parentJob ? parentJob.total : undefined,
		);

		logger.info(
			{
				jobId: parentJob.id,
				mediaSourceId,
				force: force ?? false,
			},
			"Batch tagging dispatch queued",
		);

		return {
			success: true,
			message: "Batch tagging dispatch queued",
			jobId: parentJob.id,
		};
	}),

	ccipVectorStatus,
	startCcipExtraction,
	scanBatchCcipTargets: os.scanBatchCcipTargets.handler(async ({ input }) => ({
		count: await countCcipTargets(db, input),
	})),

	startBatchCcipExtraction: os.startBatchCcipExtraction.handler(
		async ({ input }) => {
			const { mediaSourceId, force } = input;
			const jobRepo = services.getJobRepository();
			const parent =
				(await queueFixedBatch(db, { kind: "ccip", mediaSourceId, force })) ??
				(await jobRepo.createBatch(
					{
						type: "batch_ccip_parent",
						status: "in_progress",
						mediaSourceId,
						payload: {
							total: 0,
							processed: 0,
							failed: 0,
							mediaSourceId,
							force,
						},
					},
					{
						type: "batch_ccip_dispatch",
						mediaSourceId,
						payload: { mediaSourceId, force },
					},
				));
			notifyBatchQueued(
				parent.id,
				"total" in parent ? parent.total : undefined,
			);
			logger.info(
				{
					jobId: parent.id,
					mediaSourceId,
					force: force ?? false,
				},
				"Batch CCIP dispatch queued",
			);
			return {
				success: true,
				message: "Batch CCIP dispatch queued",
				jobId: parent.id,
			};
		},
	),

	queueRegionTags: os.queueRegionTags.handler(async ({ input }) => {
		const jobIds = await queueRegionTags(input);
		for (const id of jobIds) notifyBatchQueued(id);
		return { jobIds };
	}),
	regionSimilarityStatus: os.regionSimilarityStatus.handler(({ input }) =>
		regionSimilarityStatus(input),
	),
	similarRegions: os.similarRegions.handler(({ input }) =>
		similarRegions(input),
	),
	listRegions: os.listRegions.handler(async ({ input }) => {
		return listRegions(db, await regionSource(input.mediaId));
	}),
	regionTargets: os.regionTargets.handler(({ input }) =>
		findRegionTargets(db, input.kind, input.query),
	),
	searchRegions: os.searchRegions.handler(({ input }) =>
		searchRegions(db, input, async (mediaId) => {
			try {
				return (await regionSource(mediaId)).revision;
			} catch (error) {
				logger.warn(
					{ err: error, mediaId },
					"Skipping unavailable region source",
				);
				return null;
			}
		}),
	),
	changeRegion: os.changeRegion.handler(async ({ input }) => {
		const source = await regionSource(input.mediaId);
		if (input.action === "tag") {
			const region = await assertRegion(db, source, input);
			if (region.state !== "registered")
				throw new Error("Register before tagging");
			const crop = await render(source, input, false);
			const result = await taggingService.getTags(
				new Uint8Array(Buffer.from(crop.imageBase64, "base64")).buffer,
			);
			return db.transaction(async (tx) => {
				await lockRegionSource(tx, source);
				await verifySource(source, tx);
				return changeRegion(tx, source, input, result);
			});
		}
		return changeRegion(db, source, input);
	}),
	renderRegion: os.renderRegion.handler(async ({ input }) =>
		render(await regionSource(input.mediaId), input, input.transparent),
	),
	materializeRegion: os.materializeRegion.handler(async ({ input }) => {
		const source = await regionSource(input.mediaId);
		return materialize(
			source,
			input,
			await render(source, input, input.transparent),
		);
	}),
	segmentRegion: os.segmentRegion.handler(async ({ input }) => {
		// Uploaded crops are terminal requests even when this peer has its own remote configured.
		const buffer = Buffer.from(await input.file.arrayBuffer());
		const options = createNativeInferenceOptions(
			services.getConfigService().getConfig().ai,
		);
		return withDetectionImage(buffer, async (imagePath) => ({
			imageBase64: await segmentLocal(imagePath, options),
		}));
	}),
	detectAndCropCharacters: os.detectAndCropCharacters.handler(
		async ({ input }) => {
			const startedAt = Date.now();
			const logContext =
				"file" in input
					? {
							inputType: "file",
							fileName: input.file.name,
							fileSize: input.file.size,
							transparent: input.transparent,
						}
					: {
							inputType: "media",
							mediaId: input.mediaId,
							transparent: input.transparent,
						};
			logger.info(logContext, "Character detection and cropping started");
			try {
				const transparent = input.transparent ?? false;

				const config = services.getConfigService().getConfig();
				const inferenceOptions = createNativeInferenceOptions(config.ai);
				async function detectLocal(imagePath: string) {
					const detections = await inferenceLifecycle.run(
						"detection",
						async () =>
							nativeInferenceProcess.call(
								"detectPerson",
								imagePath,
								undefined,
								undefined,
								undefined,
								undefined,
								inferenceOptions,
							),
					);
					return {
						detections: await Promise.all(
							detections.map((det, idx) =>
								cropDetection(
									imagePath,
									det,
									idx,
									transparent,
									inferenceOptions,
								),
							),
						),
					};
				}

				let source: Awaited<ReturnType<typeof regionSource>> | undefined;
				let result: DetectAndCropResponse;
				let remote = false;
				if ("file" in input) {
					const buffer = Buffer.from(await input.file.arrayBuffer());
					result = await withDetectionImage(buffer, detectLocal);
				} else {
					source = await regionSource(input.mediaId);
					const remoteUrl = resolveRemoteAiUrl(config.ai.baseUrl);
					result = await withDetectionImage(source, async (imagePath) => {
						if (!remoteUrl) return detectLocal(imagePath);
						remote = true;
						return detectAndCropResponseSchema.assert(
							await callRemoteCrop(
								remoteUrl,
								Buffer.from(await Bun.file(imagePath).bytes()),
								path.basename(imagePath),
								transparent,
								config.ai.timeoutMs,
							),
						);
					});
				}
				logger.info(
					{
						...logContext,
						execution: remote ? "remote" : "local",
						detectionCount: result.detections.length,
						durationMs: Date.now() - startedAt,
					},
					"Character detection and cropping completed",
				);
				return source ? await saveDetections(source, result, remote) : result;
			} catch (error) {
				logger.error(
					{
						err: error,
						...logContext,
						durationMs: Date.now() - startedAt,
					},
					"Character detection and cropping failed",
				);
				const message =
					error instanceof Error ? error.message : "Unknown error";
				throw new ORPCError("UNPROCESSABLE_CONTENT", {
					message: `Character detection and cropping failed: ${message}`,
				});
			}
		},
	),
});
