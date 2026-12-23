import {
	videoCheckpointSchema,
	type DownloadOutput,
} from "../storage/video-checkpoint";
import { afterJobCommit } from "../db/job-effects";
import {
	reserveStage,
	forgetStage,
	STAGE_DIRECTORY,
} from "../storage/media-stage";
import { fileIdentity } from "../storage/media-publication";
import { trackPublishedLink } from "../storage/publication";
import type { MediaStorageResult } from "@solid-imager/core/ports";
import { withClaimWrite } from "./claim-guard";
/**
 * Download Jobs - Handles downloading media from URLs
 */

import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import type { Transaction } from "@solid-imager/core/ports";
import { ResourceConflictError } from "@solid-imager/core/errors";
import { getExecutor } from "~/infrastructure/db/executor";
import path from "node:path";
import {
	type AddMediaRequest,
	savedDownloadRegistration,
	type DownloadItem,
	downloadItemSchema,
} from "@solid-imager/core/media";
import {
	generateMediaFilename,
	getMediaTypeFromExtension,
} from "@solid-imager/core/media/files";
import { asyncPool, isRecord } from "@solid-imager/core/utils";
import type * as ark from "@solid-imager/core/validation";
import { importWorkOwner, type Job } from "@solid-imager/core/jobs";
import { createImportBatch, lockActiveDownloadUrls } from "@solid-imager/db";
import { DrizzleTransactionManager } from "~/infrastructure/db/transaction-manager";
import { reserveDownload } from "@solid-imager/db";

import { RealtimeEventBus } from "~/infrastructure/events/realtime-event-bus";
import { waitForDownloadRateLimit } from "~/infrastructure/jobs/download-rate-limiter";
import { logger } from "~/infrastructure/logger";
import {
	MediaRepository,
	JobRepository,
	DrizzleSourceRepository,
	TagDictionaryRepository,
} from "~/infrastructure/db/repositories";
import { ServerMediaStorage } from "~/infrastructure/storage/server-media-storage";
import { downloadUgoiraArchive } from "~/infrastructure/services/ugoira-download";
import { convertUgoiraToMp4 } from "~/infrastructure/services/ugoira-converter";
import {
	fetchTwitterPost,
	getTwitterPostReference,
} from "~/infrastructure/services/twitter-post";

const DATE_REGEX = /(\d{4})(\d{2})(\d{2})/;
const MEDIA_EXTENSION_BY_CONTENT_TYPE: Readonly<Record<string, string>> = {
	"image/avif": ".avif",
	"image/bmp": ".bmp",
	"image/gif": ".gif",
	"image/jpeg": ".jpg",
	"image/jpg": ".jpg",
	"image/png": ".png",
	"image/svg+xml": ".svg",
	"image/tiff": ".tiff",
	"image/webp": ".webp",
	"video/mp4": ".mp4",
	"video/webm": ".webm",
};

type DownloadRegistration = ark.Output<typeof savedDownloadRegistration>;

type PostReference = NonNullable<ReturnType<typeof getTwitterPostReference>>;

async function reserveVideoStage(job: Job, basePath: string, dir: string) {
	if (!job.claimToken || !job.mediaSourceId) return;
	return reserveStage(job.mediaSourceId, basePath, dir, {
		jobId: job.id,
		token: job.claimToken,
	});
}

async function removeVideoStage(output: DownloadOutput) {
	if (!output.stageId) return;
	const dir = path.dirname(output.filePath);
	if (!STAGE_DIRECTORY.test(path.basename(dir)))
		throw new Error("Invalid video stage");
	await fs.rmdir(dir).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== "ENOENT") throw error;
	});
	await forgetStage(output.stageId);
}

function inSource(output: DownloadOutput, root: string) {
	const dir = path.dirname(output.filePath);
	return output.stageId
		? STAGE_DIRECTORY.test(path.basename(dir)) && path.dirname(dir) === root
		: dir === root;
}

async function stageTwitterDownloads(
	postReference: PostReference,
	item: DownloadItem,
	basePath: string,
	job: Job,
	outputs: DownloadOutput[],
	previousSet: string | undefined,
	persist: (count: number, set: string) => Promise<void>,
) {
	const post = await fetchTwitterPost(postReference.id);
	const videos =
		postReference.videoIndex === undefined
			? post.videos
			: post.videos.filter((video) => video.index === postReference.videoIndex);
	if (!videos.length)
		throw new Error("vxTwitter returned no downloadable MP4 for the post");
	// Re-fetch the manifest after an interrupted transfer, but never mix different attachments.
	const set = createHash("sha256")
		.update(
			JSON.stringify(
				videos.map((video) => [video.index, new URL(video.url).pathname]),
			),
		)
		.digest("hex");
	if (previousSet && previousSet !== set)
		throw new Error("X attachments changed during download");
	await fs.mkdir(basePath, { recursive: true });
	for (let index = outputs.length; index < videos.length; index++) {
		const media = videos[index];
		const response = await fetchMedia(
			media.url,
			{ Accept: "*/*" },
			{ redirect: "error", signal: AbortSignal.timeout(120_000) },
		);
		if (response.extension !== ".mp4")
			throw new Error("vxTwitter video did not return an MP4");
		const { extension } = response;
		const name = generateMediaFilename(item, extension);
		const indexed =
			videos.length === 1
				? name
				: `${path.basename(name, extension)}_${index}${extension}`;
		const targetPath = path.resolve(basePath, indexed);
		const stream = response.body.body;
		if (!stream) throw new Error("X media response body is empty");
		const staging = job.claimToken
			? await fs.mkdtemp(path.join(basePath, ".solid-imager-"))
			: undefined;
		const filePath = path.resolve(
			staging ?? basePath,
			`.${job.id}-vx-${job.attemptCount}-${index}${extension}`,
		);
		let stageId: string | undefined;
		try {
			if (staging) stageId = await reserveVideoStage(job, basePath, staging);
			await fs.writeFile(filePath, stream.values(), { flag: "wx" });
		} catch (error) {
			if (staging) {
				await fs.rm(staging, { recursive: true, force: true });
				if (stageId) await forgetStage(stageId);
			} else if (!isRecord(error) || error.code !== "EEXIST")
				await fs.rm(filePath, { force: true });
			throw error;
		}
		outputs.push({
			filePath,
			stageId,
			targetPath,
			metadata: {
				description: post.text,
				dateEpoch: post.dateEpoch,
				width: media.size?.width,
				height: media.size?.height,
			},
		});
		await persist(videos.length, set);
	}
}

/**
 * Formats download metadata as Markdown for the description field.
 */
function formatMetadataAsMarkdown(item: DownloadItem): string {
	return item.description || "";
}

/**
 * helper to resolve creation date
 */
function resolveCreatedAt(
	item: DownloadItem,
	metadata: DownloadOutput["metadata"],
	fileMeta: { createdAt: Date },
): Date {
	if (item.createdAt) {
		const d = new Date(item.createdAt);
		if (!Number.isNaN(d.getTime())) {
			return d;
		}
	}
	if (metadata.dateEpoch !== undefined)
		return new Date(metadata.dateEpoch * 1000);
	if (metadata.upload_date) {
		const d = new Date(metadata.upload_date.replace(DATE_REGEX, "$1-$2-$3"));
		if (!Number.isNaN(d.getTime())) {
			return d;
		}
	}
	return fileMeta.createdAt;
}

/** A completed clip is durable before linking it. Its cursor advances with registration. */
async function handleVideoDownload(
	postReference: PostReference | undefined,
	item: DownloadItem,
	mediaSourceId: string,
	basePath: string,
	job: Job,
) {
	const durable = !!(job.claimToken || importWorkOwner(job));
	const payload = isRecord(job.payload) ? job.payload : {};
	const checkpoint = videoCheckpointSchema.parse(durable ? payload : {});
	const outputs = checkpoint.downloadOutputs ?? [];
	if (
		checkpoint.nextOutput > outputs.length ||
		(checkpoint.videoCount !== undefined &&
			outputs.length > checkpoint.videoCount)
	)
		throw new Error("Invalid video checkpoint");
	const save = async (nextOutput: number) => {
		if (!durable) return;
		await JobRepository.update(
			job.id,
			{
				payload: {
					...payload,
					...checkpoint,
					downloadOutputs: outputs,
					nextOutput,
				},
			},
			job.attemptCount,
			job.claimToken,
		);
	};
	const persist = async (count: number, set?: string) => {
		checkpoint.videoCount = count;
		checkpoint.videoSet = set;
		const output = outputs.at(-1);
		if (!output) throw new Error("Missing staged video");
		if (job.claimToken)
			output.identity = await requireIdentity(output.filePath);
		try {
			await save(checkpoint.nextOutput);
		} catch (error) {
			// A lost commit reply may have left the file referenced by a new worker.
			const current = await JobRepository.findById(job.id);
			const retained = videoCheckpointSchema.parse(
				current?.payload ?? {},
			).downloadOutputs;
			if (!retained?.some((entry) => entry.filePath === output.filePath))
				await fs.rm(output.filePath, { force: true });
			throw error;
		}
	};
	if (
		!outputs.length ||
		outputs.length < (checkpoint.videoCount ?? outputs.length)
	) {
		if (item.ugoira) {
			outputs.push(await stageUgoira(item, basePath, job));
			await persist(1);
		} else if (postReference)
			await stageTwitterDownloads(
				postReference,
				item,
				basePath,
				job,
				outputs,
				checkpoint.videoSet,
				persist,
			);
		else throw new Error("Missing video source");
	}
	for (let i = checkpoint.nextOutput; i < outputs.length; i++) {
		const output = outputs[i];
		const root = path.resolve(basePath);
		if (!inSource(output, root) || path.dirname(output.targetPath) !== root)
			throw new Error("Video checkpoint is outside the source");
		if (durable && (await JobRepository.isCancellationRequested(job.id))) {
			for (const remaining of outputs.slice(i)) {
				if (
					inSource(remaining, root) &&
					path.basename(remaining.filePath).startsWith(`.${job.id}-`) &&
					remaining.identity &&
					(await fileIdentity(remaining.filePath)) === remaining.identity
				) {
					await fs.rm(remaining.filePath, { force: true });
					await removeVideoStage(remaining);
				}
			}
			return;
		}
		if (job.claimToken && !output.identity) {
			// Upgrade an old checkpoint while its private file can still prove ownership.
			output.identity = await requireIdentity(output.filePath);
			await save(i);
		}
		await publishDownloadOutput(job, output, () => save(i), !!item.ugoira);
		await removeVideoStage(output);
		const { metadata, targetPath } = output;
		const filePath = path.relative(root, targetPath);
		const registration = {
			filePath,
			description:
				item.description || metadata.description || metadata.title || null,
			createdAt: resolveCreatedAt(item, metadata, {
				createdAt: (await fs.stat(targetPath)).birthtime,
			}),
			sourceUrls: Array.from(
				new Set([item.targetUrl ?? "", ...(item.sourceUrls ?? [])]),
			),
		};
		try {
			await registerMedia(
				registration,
				mediaSourceId,
				item,
				basePath,
				job,
				async () => {
					if (
						output.identity &&
						(await fileIdentity(targetPath)) !==
							(output.publishedIdentity ?? output.identity)
					)
						throw new Error("Published video changed before registration");
					await save(i + 1);
				},
			);
		} catch (error) {
			if (
				!durable &&
				item.ugoira &&
				!(await MediaRepository.findByPath(mediaSourceId, filePath))
			)
				await fs.unlink(targetPath);
			throw error;
		}
	}
}

async function requireIdentity(file: string) {
	const identity = await fileIdentity(file);
	if (!identity) throw new Error("Missing or invalid staged video");
	return identity;
}

async function publishDownloadOutput(
	job: Job,
	output: DownloadOutput,
	checkpoint: () => Promise<void>,
	ugoira: boolean,
) {
	const { filePath, identity } = output;
	const dir = path.dirname(output.targetPath);
	const { name, ext } = path.parse(output.targetPath);
	let collisionIndex = 0;
	if (filePath === output.targetPath)
		throw new Error("Invalid video staging path");
	for (;;) {
		const published = await downloadWrite(job, async () => {
			if (identity) {
				const staged = await fileIdentity(filePath);
				const target = await fileIdentity(output.targetPath);
				if (staged && staged !== identity)
					throw new Error("Staged video was replaced");
				if (target === (output.publishedIdentity ?? identity)) return true;
				if (!staged || output.publishedIdentity)
					throw new Error("Published video missing or replaced");
			}
			try {
				await fs.link(filePath, output.targetPath);
				trackPublishedLink(filePath, output.targetPath);
				if (identity && (await fileIdentity(output.targetPath)) !== identity)
					throw new Error("Published video was replaced");
			} catch (error) {
				if (!isRecord(error)) throw error;
				if (error.code === "EEXIST") return false;
				if (!identity && error.code === "ENOENT") {
					await fs.access(output.targetPath);
					return true;
				}
				if (
					!["ENOTSUP", "EPERM", "EXDEV", "EOPNOTSUPP", "ENOSYS"].includes(
						String(error.code),
					)
				)
					throw error;
				throw new Error(
					`Publishing ${ugoira ? "ugoira" : "video"} requires a destination that allows hard links`,
					{ cause: error },
				);
			}
			if (identity) {
				output.publishedIdentity = await requireIdentity(output.targetPath);
				await checkpoint();
			}
			return true;
		});
		if (published) break;
		output.targetPath = path.join(dir, `${name}_(${++collisionIndex})${ext}`);
		await checkpoint();
	}
	// Keep the private name until the guard commits. Recovery can identify either link.
	if (identity && (await fileIdentity(filePath)) !== identity) return;
	if (!identity && ugoira) return fs.rm(filePath, { force: true });
	try {
		await fs.unlink(filePath);
	} catch (error) {
		if (!isRecord(error) || error.code !== "ENOENT") throw error;
	}
}

function buildFetchHeaders(item: DownloadItem): Record<string, string> {
	const isDanbooru = item.targetUrl?.includes("donmai.us");

	if (isDanbooru) {
		// Mimic simple curl/browser behavior for Danbooru CDN
		return {
			"User-Agent": "curl/8.7.1", // Try a very simple UA if browser UA fails
			Accept: "*/*",
		};
	}

	const headers: Record<string, string> = {
		"User-Agent":
			item.userAgent ||
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
		Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
	};

	// Use the post url as referer to avoid hotlink prevention
	if (item.sourceUrls && item.sourceUrls.length > 0) {
		const refUrl = item.sourceUrls.at(-1);
		if (refUrl) {
			headers.Referer = refUrl;
		}
	} else if (item.targetUrl) {
		headers.Referer = `${new URL(item.targetUrl).origin}/`;
	}

	return headers;
}

async function fetchMedia(
	url: string,
	headers: Record<string, string>,
	options?: RequestInit,
) {
	await waitForDownloadRateLimit();
	const body = await fetch(url, { ...options, headers });
	if (!body.ok) {
		throw new Error(
			`Failed to download media: ${body.status} ${body.statusText}`,
		);
	}
	const contentType = body.headers
		.get("content-type")
		?.split(";", 1)[0]
		.trim()
		.toLowerCase();
	const extension =
		contentType && Object.hasOwn(MEDIA_EXTENSION_BY_CONTENT_TYPE, contentType)
			? MEDIA_EXTENSION_BY_CONTENT_TYPE[contentType]
			: undefined;
	if (!extension) {
		throw new Error(
			`Unsupported direct media content type: ${contentType ?? "unknown content type"}`,
		);
	}
	return { body, extension };
}

async function downloadWrite<T>(job: Job, work: () => Promise<T>) {
	return job.claimToken ? withClaimWrite(job, work) : work();
}

/**
 * Handles direct image and video downloads (non-Twitter).
 */
async function handleDirectMediaDownload(
	item: DownloadItem,
	mediaSourceId: string,
	basePath: string,
	job: Job,
) {
	if (!item.targetUrl) {
		throw new Error("Missing targetUrl for direct download");
	}

	logger.info(
		{ url: item.targetUrl },
		"[DownloadJob] Using direct media download method",
	);

	try {
		const { body, extension } = await fetchMedia(
			item.targetUrl,
			buildFetchHeaders(item),
		);
		const filename = generateMediaFilename(item, extension);

		const arrayBuffer = await body.arrayBuffer();

		let createdAt = item.createdAt ? new Date(item.createdAt) : undefined;

		if (!createdAt) {
			const postId = item.sourceUrls
				?.map(getTwitterPostReference)
				.find(Boolean)?.id;
			if (postId) {
				try {
					const post = await fetchTwitterPost(postId);
					createdAt = new Date(post.dateEpoch * 1000);
				} catch (error) {
					logger.warn(
						{ err: error, postId },
						"Failed to fetch X post timestamp",
					);
				}
			}
		}

		const registration = (fileInfo: MediaStorageResult): AddMediaRequest => ({
			mediaSourceId,
			filePath: fileInfo.filePath,
			fileName: fileInfo.fileName,
			mediaType: getMediaTypeFromExtension(fileInfo.filePath),
			description: formatMetadataAsMarkdown(item),
			width: fileInfo.width,
			height: fileInfo.height,
			fileSize: fileInfo.size,
			createdAt: createdAt ?? fileInfo.createdAt,
			modifiedAt: fileInfo.modifiedAt,
			sourceUrls: Array.from(
				new Set([item.targetUrl ?? "", ...(item.sourceUrls ?? [])]),
			),
		});
		let checkpointed = false;
		const token = job.claimToken;
		const fileInfo = await ServerMediaStorage.saveFile(
			basePath,
			{ name: filename, arrayBuffer: async () => arrayBuffer },
			{
				filename,
				overwrite: false,
				autoIncrement: true,
				...(token && {
					recovery: {
						sourceId: mediaSourceId,
						intent: (info: MediaStorageResult) => ({
							kind: "downloadImage" as const,
							workId: job.id,
							attempt: job.attemptCount ?? 0,
							claimToken: token,
							savedDownload: savedDownloadRegistration.parse(
								registration(info),
							),
						}),
					},
					publish: async (
						info: MediaStorageResult,
						commit: () => Promise<void>,
					) => {
						await downloadWrite(job, async () => {
							await checkpointDownload(registration(info), job);
							await commit();
						});
						checkpointed = true;
					},
				}),
			},
		);
		const newMedia = registration(fileInfo);
		if (!checkpointed) await checkpointDownload(newMedia, job);
		await registerMedia(newMedia, mediaSourceId, item, basePath, job);
		logger.info(
			{ url: item.targetUrl },
			"[DownloadJob] Download completed successfully",
		);
	} catch (error) {
		logger.error(
			{ err: error, url: item.targetUrl },
			"[DownloadJob] Download failed",
		);

		// Notify frontend through the typed event bus.
		RealtimeEventBus.publishSource(mediaSourceId, "download-error", {
			url: item.targetUrl,
			error: error instanceof Error ? error.message : String(error),
		});

		throw error;
	}
}

async function stageUgoira(
	item: DownloadItem,
	basePath: string,
	job: Job,
): Promise<DownloadOutput> {
	if (!item.ugoira || !item.targetUrl)
		throw new Error("Missing ugoira download metadata");
	await fs.mkdir(basePath, { recursive: true });
	const staging = await fs.mkdtemp(path.join(basePath, ".xtracter-ugoira-"));
	let stageId: string | undefined;
	let retained = false;
	try {
		stageId = await reserveVideoStage(job, basePath, staging);
		const archivePath = path.join(staging, "frames.zip");
		const videoPath = path.join(staging, "animation.mp4");
		await waitForDownloadRateLimit();
		await downloadUgoiraArchive(item, archivePath);
		const { width, height } = await convertUgoiraToMp4(
			archivePath,
			videoPath,
			item.ugoira.frames,
		);
		const stats = await fs.stat(videoPath);
		const filePath = path.resolve(
			stageId ? staging : basePath,
			`.${job.id}-ugoira-${crypto.randomUUID()}.mp4`,
		);
		const targetPath = path.resolve(
			basePath,
			generateMediaFilename(item, ".mp4"),
		);
		await fs.rename(videoPath, filePath);
		if (stageId) {
			await fs.rm(archivePath, { force: true });
			retained = true;
		}
		return {
			stageId,
			filePath,
			targetPath,
			metadata: { width, height, dateEpoch: stats.birthtime.getTime() / 1000 },
		};
	} finally {
		if (!retained) {
			await fs.rm(staging, { recursive: true, force: true });
			if (stageId) await forgetStage(stageId);
		}
	}
}

async function resolvePixivTags(item: DownloadItem): Promise<DownloadItem> {
	const tags = item.tags;
	if (!tags?.length) return item;
	const pixivNames = tags
		.filter((tag) => tag.source === "pixiv")
		.map((tag) => tag.name);
	if (!pixivNames.length) return item;

	const matches = await TagDictionaryRepository.matchNames(pixivNames);
	return {
		...item,
		tags: tags.map((tag) => {
			const name = tag.source === "pixiv" ? matches.get(tag.name) : undefined;
			return name ? { ...tag, name } : tag;
		}),
	};
}

export async function processDownloadJob(job: Job): Promise<void> {
	const mediaSourceId = job.mediaSourceId;
	if (!mediaSourceId) {
		logger.error({ jobId: job.id }, "Missing mediaSourceId in download job");
		return;
	}
	const input = downloadItemSchema.parse(job.payload);

	if (!input.targetUrl) {
		logger.error({ job }, "[DownloadJob] Job payload missing targetUrl");
		throw new Error("Download job payload missing targetUrl");
	}

	logger.info({ url: input.targetUrl }, "[DownloadJob] Starting download job");

	const sourceRepo = DrizzleSourceRepository;
	const mediaSource = await sourceRepo.findById(mediaSourceId);
	if (mediaSource?.type !== "local") {
		const error = "Media source not found or not a local source";
		logger.error({ mediaSourceId }, `[DownloadJob] ${error}`);
		RealtimeEventBus.publishSource(mediaSourceId, "download-error", {
			url: input.targetUrl,
			error,
		});
		throw new Error(error);
	}

	const connectionInfo = mediaSource.connectionInfo as { path: string };
	const basePath = connectionInfo.path;

	const postReference = getTwitterPostReference(input.targetUrl);

	try {
		if (
			job.claimToken &&
			isRecord(job.payload) &&
			job.payload.downloadRegistered === true
		)
			return;
		const item = await resolvePixivTags(input);
		if (isRecord(job.payload) && job.payload.savedDownload) {
			const saved = savedDownloadRegistration.parse(job.payload.savedDownload);
			await registerMedia(saved, mediaSourceId, item, basePath, job);
			return;
		}
		if (item.ugoira || postReference) {
			await handleVideoDownload(
				postReference,
				item,
				mediaSourceId,
				basePath,
				job,
			);
		} else {
			await handleDirectMediaDownload(item, mediaSourceId, basePath, job);
		}
	} catch (error) {
		logger.error(
			{ err: error, url: input.targetUrl },
			"[DownloadJob] Job execution failed",
		);
		// Notify frontend through the typed event bus.
		RealtimeEventBus.publishSource(mediaSourceId, "download-error", {
			url: input.targetUrl,
			error: error instanceof Error ? error.message : String(error),
		});
		throw error;
	}
}

/**
 * Helper to update existing media with download metadata when media already exists
 * (handles race condition with FileWatcherService)
 */
async function updateExistingMediaWithMetadata(
	mediaId: string,
	mediaSourceId: string,
	newMedia: DownloadRegistration,
	item: DownloadItem,
	tx: Transaction,
): Promise<void> {
	const { MediaProcessingService } =
		await import("~/infrastructure/services/media-processing-service");

	await MediaProcessingService.addContextMetadataToExistingMedia(
		mediaId,
		{
			description: newMedia.description ?? undefined,
			sourceUrls: newMedia.sourceUrls,
			authors: item.authors,
			tags: item.tags,
			characters: item.characters,
			ips: item.ips,
			projects: item.projects,
		},
		tx,
	);

	afterJobCommit(() =>
		RealtimeEventBus.publishSource(mediaSourceId, "media-added", {
			mediaId,
			filePath: newMedia.filePath,
		}),
	);
	logger.info(
		{ mediaId },
		"[DownloadJob] Existing media updated with download metadata",
	);
}

async function checkpointDownload(newMedia: AddMediaRequest, job: Job) {
	if (job.claimToken || importWorkOwner(job)) {
		const producer = await JobRepository.findById(job.id);
		if (!isRecord(producer?.payload) || producer.cancelRequestedAt)
			throw new Error("Download no longer active");
		await JobRepository.update(
			job.id,
			{
				payload: {
					...producer.payload,
					savedDownload: savedDownloadRegistration.parse(newMedia),
				},
			},
			job.attemptCount,
			job.claimToken,
		);
	}
}

async function registerMedia(
	newMedia: DownloadRegistration,
	mediaSourceId: string,
	item: DownloadItem,
	basePath: string,
	job: Job,
	advance?: () => Promise<void>,
) {
	const owner = importWorkOwner(job);
	const complete = async () => {
		if (advance) return advance();
		if (!job.claimToken) return;
		const current = await JobRepository.findById(job.id);
		if (!isRecord(current?.payload))
			throw new Error("Download no longer active");
		await JobRepository.update(
			job.id,
			{ payload: { ...current.payload, downloadRegistered: true } },
			job.attemptCount,
			job.claimToken,
		);
	};
	await downloadWrite(job, async () => {
		try {
			// Use MediaProcessingService for unified registration and processing
			const { MediaProcessingService } =
				await import("~/infrastructure/services/media-processing-service");

			const insertedMedia = await MediaProcessingService.registerAndProcess(
				mediaSourceId,
				newMedia.filePath,
				{
					description: newMedia.description ?? undefined,
					createdAt: newMedia.createdAt,
					sourceUrls: newMedia.sourceUrls,
					authors: item.authors,
					tags: item.tags,
					characters: item.characters,
					ips: item.ips,
					projects: item.projects,
					generationInfo: item.generationInfo,
				},
				...(owner ? ([owner] as const) : []),
			);

			logger.info(
				{ mediaId: insertedMedia.id, filePath: newMedia.filePath },
				"[DownloadJob] Media registered via MediaProcessingService",
			);
		} catch (error) {
			// Handle race condition with FileWatcherService
			const existing = await MediaRepository.findByPath(
				mediaSourceId,
				newMedia.filePath,
			);
			if (existing) {
				await DrizzleTransactionManager.transaction(async (tx) => {
					if (owner) {
						await JobRepository.createIfUnique(
							{
								type: "processMedia",
								mediaSourceId,
								payload: { mediaId: existing.id, sourcePath: basePath },
							},
							owner,
							tx,
						);
					}
					await updateExistingMediaWithMetadata(
						existing.id,
						mediaSourceId,
						newMedia,
						item,
						tx,
					);
				});
			} else {
				throw error;
			}
		}

		await complete();
	});
}

/** A stable queue identity for a submitted import; retained even after the download finishes. */
export function importDownloadJobId(requestId: string): string {
	const bytes = createHash("sha1")
		.update("solid-imager:import-download:")
		.update(requestId)
		.digest()
		.subarray(0, 16);
	bytes[6] = (bytes[6] & 0x0f) | 0x50;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Queue one target per distinct approved URL, or skip it if it is already saved. */
export async function queueDownloadJobs(
	mediaSourceId: string,
	items: DownloadItem[],
	options: { transaction?: Transaction; requestIds?: string[] } = {},
): Promise<{ jobCount: number; skippedCount: number; batchId?: string }> {
	if (options.requestIds && options.requestIds.length !== items.length)
		throw new Error("Import queue identities must match the items");
	if (options.requestIds && !options.transaction) {
		return DrizzleTransactionManager.transaction((transaction) =>
			queueDownloadJobs(mediaSourceId, items, { ...options, transaction }),
		);
	}
	const sourceRepo = DrizzleSourceRepository;
	const mediaSource = await sourceRepo.findById(
		mediaSourceId,
		options.transaction,
	);
	if (mediaSource?.type !== "local") {
		throw new Error("Media source not found or not a local source");
	}

	const seenUrls = new Set<string>();
	const entries = items
		.map((item, index) => ({ item, requestId: options.requestIds?.[index] }))
		.filter(({ item, requestId }) => {
			if (!requestId || !item.targetUrl) return true;
			if (seenUrls.has(item.targetUrl)) return false;
			seenUrls.add(item.targetUrl);
			return true;
		});
	if (options.requestIds) {
		const active = await lockActiveDownloadUrls(
			getExecutor(options.transaction),
			mediaSourceId,
			[...seenUrls],
		);
		if (active.size) {
			throw new ResourceConflictError(
				"Some selected files are already being downloaded to this destination. Wait for those downloads to finish or deselect the matching requests.",
			);
		}
	}
	// Look for saved media after checking active downloads.
	const poolResults = await asyncPool(entries, 5, async ({ item }) => {
		const urls = item.sourceUrls || [];
		if (urls.length < 2) return { item, skip: false };
		const existingMediaId = await MediaRepository.findMediaIdWithMatchingUrlSet(
			urls,
			options.transaction,
		);
		if (existingMediaId) {
			logger.info(
				{ urls, existingMediaId, fileName: item.fileName },
				"Skipping duplicate download item (source URLs already exist)",
			);
			return { item, skip: true, mediaId: existingMediaId };
		}
		return { item, skip: false };
	});

	if (items.length > 1) {
		const targets = entries.map(({ item, requestId }, index) => {
			const result = poolResults[index];
			return {
				label: path.win32.basename(
					item.fileName || generateMediaFilename(item, ""),
				),
				mediaId:
					result.status === "fulfilled" ? result.value.mediaId : undefined,
				skipped: result.status === "fulfilled" && result.value.skip,
				work: {
					...(requestId ? { id: importDownloadJobId(requestId) } : {}),
					type: "downloadImage",
					payload: {
						...item,
						description: item.description ?? formatMetadataAsMarkdown(item),
					},
				},
			};
		});
		const insert = (tx: Transaction) =>
			createImportBatch(getExecutor(tx), mediaSourceId, targets);
		const batch = options.transaction
			? await insert(options.transaction)
			: await DrizzleTransactionManager.transaction(insert);
		const skippedCount = targets.filter((target) => target.skipped).length;
		return {
			jobCount: targets.length - skippedCount,
			skippedCount,
			batchId: batch.id,
		};
	}
	const [entry] = entries;
	if (!entry) return { jobCount: 0, skippedCount: 0 };
	const [result] = poolResults;
	if (result.status === "fulfilled" && result.value.skip)
		return { jobCount: 0, skippedCount: 1 };
	const { item, requestId } = entry;
	const jobCount = await reserveDownload(
		getExecutor(options.transaction),
		mediaSourceId,
		{
			...item,
			description: item.description ?? formatMetadataAsMarkdown(item),
			createdAt: item.createdAt ? new Date(item.createdAt) : undefined,
		},
		requestId ? importDownloadJobId(requestId) : undefined,
	);
	return { jobCount, skippedCount: 0 };
}
