import {
	regionSource,
	verifySource,
	saveDetections,
	materialize,
} from "../../services/region-source";
import {
	assertRegion,
	listRegions,
	changeRegion,
	findRegionTargets,
	searchRegions,
} from "@solid-imager/db";
import type { RegionRef } from "@solid-imager/core/tagging";
import { ResourceConflictError } from "@solid-imager/core/errors";
import { notifyJob } from "~/infrastructure/events/state-notifications";
import { RealtimeEventBus } from "~/infrastructure/events/realtime-event-bus";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { implement, ORPCError } from "@orpc/server";
import { createClient } from "@solid-imager/client";
import { aiContract, appContract } from "@solid-imager/core/contract";
import {
	detectAndCropResponseSchema,
	type NapiBBox,
} from "@solid-imager/core/tagging";
import { localConnectionSchema } from "@solid-imager/core/sources";
import type { NapiInferenceOptions } from "dghs-imgutils-rs";
import { findLatestCcipJob } from "@solid-imager/db";
import sharp from "sharp";
import { inferenceLifecycle } from "~/infrastructure/ai/inference-lifecycle";
import { nativeInferenceProcess } from "~/infrastructure/ai/native-inference-process";
import { createNativeInferenceOptions } from "~/infrastructure/ai/inference-options";
import { db } from "~/infrastructure/db";
import { logger } from "~/infrastructure/logger";
import { services } from "~/infrastructure/service-registry";
import { ccipVectorService } from "~/infrastructure/services/ccip-vector-service";
import { taggingService } from "~/infrastructure/services/tagging-service";
import { resolveVideoThumbnail } from "~/infrastructure/services/video-thumbnail";
import { embeddingGemmaWorker } from "~/infrastructure/ai/embedding-gemma-worker";
import {
	countCcipTargets,
	countTaggingTargets,
} from "~/infrastructure/services/ai-batch-targets";
import {
	countEmbeddingTargets,
	queueEmbeddingBatch,
} from "~/infrastructure/jobs/embedding-jobs";

function isRemoteServerLocal(url: string): boolean {
	try {
		const host = new URL(url).hostname;
		return (
			host === "localhost" ||
			host === "127.0.0.1" ||
			host === "::1" ||
			host === "0.0.0.0"
		);
	} catch {
		return true;
	}
}

function getRemoteServerUrl(): string | undefined {
	const config = services.getConfigService().getConfig();
	const url = config.ai.baseUrl;
	if (!url || url.trim() === "") return undefined;
	return url;
}

async function readFileBuffer(filePath: string): Promise<Buffer> {
	const bytes = await Bun.file(filePath).bytes();
	return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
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

async function cropDetection(
	imagePath: string,
	det: { bbox: NapiBBox; label: string; score: number },
	idx: number,
	transparent: boolean,
	inferenceOptions: NapiInferenceOptions,
) {
	const { x1, y1, x2, y2 } = det.bbox;
	const w = Math.round(x2 - x1);
	const h = Math.round(y2 - y1);

	let imageBase64: string;

	if (transparent) {
		const cropPath = path.join(
			tmpdir(),
			`crop-seg-${Date.now()}-${idx}-${Math.random().toString(36).slice(2)}.png`,
		);
		await sharp(imagePath)
			.extract({
				left: Math.round(x1),
				top: Math.round(y1),
				width: w,
				height: h,
			})
			.png()
			.toFile(cropPath);
		try {
			imageBase64 = await inferenceLifecycle.run("segmentation", async () =>
				nativeInferenceProcess.call(
					"segmentPngBase64",
					cropPath,
					undefined,
					inferenceOptions,
				),
			);
		} finally {
			await Bun.file(cropPath)
				.delete()
				.catch(() => {});
		}
	} else {
		const cropBuffer = await sharp(imagePath)
			.extract({
				left: Math.round(x1),
				top: Math.round(y1),
				width: w,
				height: h,
			})
			.webp()
			.toBuffer();
		imageBase64 = cropBuffer.toString("base64");
	}

	return {
		index: idx,
		bbox: { x1, y1, x2, y2 },
		label: det.label,
		score: det.score,
		imageBase64,
		width: w,
		height: h,
		format: transparent ? ("png" as const) : ("webp" as const),
	};
}

async function render(
	source: Awaited<ReturnType<typeof regionSource>>,
	input: RegionRef,
	transparent: boolean,
) {
	const row = await assertRegion(db, source, input);
	const { x, y, width, height } = row;
	if (x === null || y === null || !width || !height)
		throw new Error("Missing region coordinates");
	const bbox = {
		x1: Math.round(x * source.width),
		y1: Math.round(y * source.height),
		x2: Math.round((x + width) * source.width),
		y2: Math.round((y + height) * source.height),
	};
	const crop = await cropDetection(
		source.fullPath,
		{ bbox, label: row.label ?? "", score: row.score ?? 0 },
		0,
		transparent,
		createNativeInferenceOptions(services.getConfigService().getConfig().ai),
	);
	await verifySource(source);
	return { ...crop, regionId: row.id };
}
const os = implement(aiContract);

/** Initial progress is a post-commit hint; its delivery cannot undo batch acceptance. */
function notifyBatchQueued(jobId: string): void {
	try {
		RealtimeEventBus.publishJob("job-progress", {
			jobId,
			created: true,
			processed: 0,
			total: 0,
		});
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

export const aiRouter = os.router({
	offload: os.offload.handler(async () => {
		await inferenceLifecycle.offload();
		return {};
	}),
	startEmbeddingExtraction: os.startEmbeddingExtraction.handler(
		async ({ input }) => {
			const job = await queueVector("extract_embedding_vector", input);
			return {
				success: true,
				message: "EmbeddingGemma 2 extraction queued",
				jobId: job.id,
			};
		},
	),
	embeddingText: os.embeddingText.handler(async ({ input }) => ({
		feature: await embeddingGemmaWorker.encode(
			"text",
			input.text,
			createNativeInferenceOptions(services.getConfigService().getConfig().ai),
		),
	})),
	embeddingImage: os.embeddingImage.handler(async ({ input }) => {
		const directory = await mkdtemp(path.join(tmpdir(), "embeddinggemma-"));
		try {
			const filePath = path.join(directory, "image.png");
			await sharp(new Uint8Array(await input.file.arrayBuffer()))
				.png()
				.toFile(filePath);
			return {
				feature: await embeddingGemmaWorker.encode(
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

			const result = await taggingService.getTagsForMedia(
				mediaSourceId,
				mediaId,
			);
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
			const connection = localConnectionSchema.parse(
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

		const parentJob = await jobRepo.createBatch(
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
		);
		notifyBatchQueued(parentJob.id);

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

	ccipVectorStatus: os.ccipVectorStatus.handler(async ({ input }) => {
		try {
			const status = await ccipVectorService.getStatus(
				input.mediaSourceId,
				input.mediaId,
			);
			if (status.status === "ready" || status.status === "stale") {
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
	}),

	startCcipExtraction: os.startCcipExtraction.handler(async ({ input }) => {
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
	}),

	scanBatchCcipTargets: os.scanBatchCcipTargets.handler(async ({ input }) => ({
		count: await countCcipTargets(db, input),
	})),

	startBatchCcipExtraction: os.startBatchCcipExtraction.handler(
		async ({ input }) => {
			const { mediaSourceId, force } = input;
			const jobRepo = services.getJobRepository();
			const parent = await jobRepo.createBatch(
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
			);
			notifyBatchQueued(parent.id);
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

	listRegions: os.listRegions.handler(async ({ input }) =>
		listRegions(db, await regionSource(input.mediaId)),
	),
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
			await verifySource(source);
			return changeRegion(db, source, input, result);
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

				if ("file" in input) {
					const buffer = Buffer.from(await input.file.arrayBuffer());
					const inferenceOptions = createNativeInferenceOptions(
						services.getConfigService().getConfig().ai,
					);
					const tmpPath = path.join(
						tmpdir(),
						`crop-${Date.now()}-${Math.random().toString(36).slice(2)}`,
					);
					await Bun.write(tmpPath, buffer);
					try {
						const detections = await inferenceLifecycle.run(
							"detection",
							async () =>
								nativeInferenceProcess.call(
									"detectPerson",
									tmpPath,
									undefined,
									undefined,
									undefined,
									undefined,
									inferenceOptions,
								),
						);

						const resultDetections = await Promise.all(
							detections.map(async (det, idx) =>
								cropDetection(tmpPath, det, idx, transparent, inferenceOptions),
							),
						);

						logger.info(
							{
								...logContext,
								detectionCount: resultDetections.length,
								durationMs: Date.now() - startedAt,
							},
							"Character detection and cropping completed",
						);
						return { detections: resultDetections };
					} finally {
						await Bun.file(tmpPath)
							.delete()
							.catch(() => {});
					}
				}

				const source = await regionSource(input.mediaId);
				const { fullPath } = source;
				const remoteUrl = getRemoteServerUrl();
				const config = services.getConfigService().getConfig();
				if (remoteUrl && !isRemoteServerLocal(remoteUrl)) {
					const fileBuffer = await readFileBuffer(fullPath);
					const result = detectAndCropResponseSchema.parse(
						await callRemoteCrop(
							remoteUrl,
							fileBuffer,
							path.basename(fullPath),
							transparent,
							config.ai.timeoutMs,
						),
					);
					logger.info(
						{
							...logContext,
							execution: "remote",
							detectionCount: result.detections.length,
							durationMs: Date.now() - startedAt,
						},
						"Character detection and cropping completed",
					);
					return await saveDetections(source, result, true);
				}

				const inferenceOptions = createNativeInferenceOptions(config.ai);
				const detections = await inferenceLifecycle.run("detection", async () =>
					nativeInferenceProcess.call(
						"detectPerson",
						fullPath,
						undefined,
						undefined,
						undefined,
						undefined,
						inferenceOptions,
					),
				);

				const resultDetections = await Promise.all(
					detections.map(async (det, idx) =>
						cropDetection(fullPath, det, idx, transparent, inferenceOptions),
					),
				);

				logger.info(
					{
						...logContext,
						execution: "local",
						detectionCount: resultDetections.length,
						durationMs: Date.now() - startedAt,
					},
					"Character detection and cropping completed",
				);
				return await saveDetections(
					source,
					{ detections: resultDetections },
					false,
				);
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
