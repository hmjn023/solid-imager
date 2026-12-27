import { uuidSchema } from "@solid-imager/core/primitives";
import type { DrizzleExecutor } from "@solid-imager/db";
import type { Stats } from "node:fs";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import {
	generateThumbnailJobPayloadSchema,
	type ThumbnailSize,
} from "@solid-imager/core/thumbnails";
import {
	readImportBatch,
	type Job,
	type JobOutput,
} from "@solid-imager/core/jobs";
import type { Media } from "@solid-imager/core/media";
import { notifyJob, notifySource } from "../events/state-notifications";
import { ImageProcessor } from "../processing/image-processor";
import { MediaRepository, DrizzleSourceRepository } from "../db/repositories";
import { resolveThumbnailDirectory } from "../runtime-paths";
import { services } from "../service-registry";

type Publication = Awaited<
	ReturnType<typeof import("./media-guard").preparePublication>
>;
async function publicationFor(
	job: Job | undefined,
	media: Pick<Media, "id" | "filePath">,
) {
	if (!job) return;
	const { preparePublication } = await import("./media-guard");
	return preparePublication(job, media.id, media.filePath);
}

const sourceRepo = DrizzleSourceRepository;

const DEFAULT_THUMBNAIL_DIR = ".cache/thumbnails";
export const THUMBNAIL_SIZE_SMALL = 256 as const;
export const THUMBNAIL_SIZE_LARGE = 512 as const;
const DEFAULT_THUMBNAIL_SIZE = THUMBNAIL_SIZE_LARGE;
const DEFAULT_THUMBNAIL_QUALITY = 80;
const ENQUEUE_CONCURRENCY = 25;
const FILE_CHECK_CONCURRENCY = 50;
const thumbnailRenders = new Map<string, Promise<void>>();

type ThumbnailQueueGlobal = typeof globalThis & {
	__THUMBNAIL_QUEUE_IN_FLIGHT__?: Map<string, Promise<void>>;
};
const thumbnailQueueGlobal = globalThis as ThumbnailQueueGlobal;
const thumbnailQueueInFlight =
	thumbnailQueueGlobal.__THUMBNAIL_QUEUE_IN_FLIGHT__ ??
	new Map<string, Promise<void>>();
thumbnailQueueGlobal.__THUMBNAIL_QUEUE_IN_FLIGHT__ = thumbnailQueueInFlight;

/**
 * Gets storage config with safe fallback for tests or when ConfigService is not registered
 */
function getStorageConfig() {
	try {
		return services.getConfigService().getConfig().storage;
	} catch {
		// Fallback for tests or when ConfigService is not registered
		return {
			thumbnailDir: resolveThumbnailDirectory(DEFAULT_THUMBNAIL_DIR),
			thumbnailSize: DEFAULT_THUMBNAIL_SIZE,
			thumbnailQuality: DEFAULT_THUMBNAIL_QUALITY,
		};
	}
}

export function getSourceCacheDir(mediaSourceId: string): string {
	const storageConfig = getStorageConfig();
	return path.join(storageConfig.thumbnailDir, mediaSourceId);
}

export function getThumbnailCacheDir(
	mediaSourceId: string,
	size: ThumbnailSize,
): string {
	const sourceCacheDir = getSourceCacheDir(mediaSourceId);
	return size === THUMBNAIL_SIZE_LARGE
		? sourceCacheDir
		: path.join(sourceCacheDir, String(size));
}

/**
 * Generates the full path for a thumbnail file given a media ID and source ID.
 * The thumbnail files are stored in WebP format.
 * @param {string} mediaSourceId - The ID of the media source.
 * @param {string} mediaId - The ID of the media item.
 * @returns {string} The absolute path to the thumbnail file.
 */
export function getThumbnailPath(
	mediaSourceId: string,
	mediaId: string,
	size: ThumbnailSize = THUMBNAIL_SIZE_LARGE,
): string {
	return path.join(
		getThumbnailCacheDir(mediaSourceId, size),
		`${mediaId}.webp`,
	);
}

/** Only remove generated files in the two owned cache directories, never follow a directory symlink. */
export async function deleteSourceThumbnails(mediaSourceId: string) {
	uuidSchema.assert(mediaSourceId);
	const root = getSourceCacheDir(mediaSourceId);
	for (const directory of [
		root,
		path.join(root, String(THUMBNAIL_SIZE_SMALL)),
	]) {
		try {
			if (!(await fs.lstat(directory)).isDirectory()) {
				if (directory === root) return;
				continue;
			}
			for await (const file of await fs.opendir(directory)) {
				if (
					file.isFile() &&
					file.name.endsWith(".webp") &&
					uuidSchema.allows(file.name.slice(0, -5))
				)
					await fs.rm(path.join(directory, file.name), { force: true });
			}
		} catch (error) {
			if (!(
				error instanceof Error &&
				"code" in error &&
				error.code === "ENOENT"
			))
				throw error;
			if (directory === root) return;
		}
	}
}

export async function thumbnailExists(
	mediaSourceId: string,
	mediaId: string,
	size: ThumbnailSize,
): Promise<boolean> {
	try {
		await fs.access(getThumbnailPath(mediaSourceId, mediaId, size));
		return true;
	} catch (error) {
		if ((error as { code?: string }).code === "ENOENT") {
			return false;
		}
		throw error;
	}
}

/**
 * Generates a thumbnail for the specified media item.
 * The thumbnail is resized, converted to WebP format, and saved to the cache directory.
 * @param {Media} media - The media object from the database.
 * @param {string} sourcePath - The absolute path to the media source directory.
 * @returns {Promise<void>} A promise that resolves when the thumbnail has been generated.
 */
export async function generateThumbnail(
	media: Pick<Media, "id" | "filePath">,
	sourcePath: string,
	mediaSourceId: string,
	job?: Job,
): Promise<void> {
	const publication = await publicationFor(job, media);
	const inputPath = path.join(sourcePath, media.filePath);
	await generateThumbnailAtSize(
		inputPath,
		mediaSourceId,
		media.id,
		THUMBNAIL_SIZE_LARGE,
		publication,
	);
	await generateThumbnailAtSize(
		getThumbnailPath(mediaSourceId, media.id, THUMBNAIL_SIZE_LARGE),
		mediaSourceId,
		media.id,
		THUMBNAIL_SIZE_SMALL,
		publication,
	);
}

function inputRevision(stats: Stats): string {
	return [stats.dev, stats.ino, stats.size, stats.mtimeMs, stats.ctimeMs].join(
		":",
	);
}

async function generateThumbnailAtSize(
	inputPath: string,
	mediaSourceId: string,
	mediaId: string,
	size: ThumbnailSize,
	publication?: Publication,
): Promise<void> {
	const inputBefore = await fs.stat(inputPath);
	const storageConfig = getStorageConfig();
	const outputPath = getThumbnailPath(mediaSourceId, mediaId, size);
	// Import and AI can request the same video frame before either has published it.
	const key = JSON.stringify([
		publication?.token,
		inputPath,
		inputRevision(inputBefore),
		outputPath,
		size,
		storageConfig.thumbnailSize,
		storageConfig.thumbnailQuality,
	]);
	const existing = thumbnailRenders.get(key);
	if (existing) return existing;

	const rendering = publishThumbnail(
		inputPath,
		inputBefore,
		outputPath,
		size,
		storageConfig,
		publication,
	).finally(() => thumbnailRenders.delete(key));
	thumbnailRenders.set(key, rendering);
	return rendering;
}

async function renderThumbnail(
	inputPath: string,
	outputPath: string,
	size: ThumbnailSize,
	storageConfig: ReturnType<typeof getStorageConfig>,
) {
	if (
		size === THUMBNAIL_SIZE_SMALL &&
		storageConfig.thumbnailSize <= THUMBNAIL_SIZE_SMALL
	) {
		await fs.copyFile(inputPath, outputPath);
	} else {
		await ImageProcessor.generateThumbnail(
			inputPath,
			outputPath,
			size === THUMBNAIL_SIZE_LARGE
				? storageConfig.thumbnailSize
				: THUMBNAIL_SIZE_SMALL,
			storageConfig.thumbnailQuality,
		);
	}
}

async function publishThumbnail(
	inputPath: string,
	inputBefore: Stats,
	outputPath: string,
	size: ThumbnailSize,
	storageConfig: ReturnType<typeof getStorageConfig>,
	publication?: Publication,
): Promise<void> {
	await fs.mkdir(path.dirname(outputPath), { recursive: true });
	const temporaryPath = `${outputPath}.${randomUUID()}.webp`;
	try {
		await renderThumbnail(inputPath, temporaryPath, size, storageConfig);
		const inputAfter = await fs.stat(inputPath);
		if (inputRevision(inputBefore) !== inputRevision(inputAfter)) {
			throw new Error(
				"Media changed during thumbnail generation; retry the operation",
			);
		}
		// Preserve the input generation even if it changes between this check and rename.
		await fs.utimes(temporaryPath, inputBefore.atime, inputBefore.mtime);
		// Readers, including AI inference, must never see a partly written thumbnail.
		const rename = async () => {
			if (
				inputRevision(inputBefore) !== inputRevision(await fs.stat(inputPath))
			)
				throw new Error("Media changed before thumbnail publication");
			await fs.rename(temporaryPath, outputPath);
		};
		if (publication) await publication.publish(rename);
		else await rename();
	} finally {
		await fs.rm(temporaryPath, { force: true });
	}
}

export async function generateThumbnailForMedia(
	mediaSourceId: string,
	mediaId: string,
	size: ThumbnailSize,
	job?: Job,
): Promise<void> {
	if (!job && services.getJobRepository?.().requestMediaProcessing) {
		const { ensureMediaOutput } = await import("./media-tasks");
		await ensureMediaOutput(mediaSourceId, mediaId, "thumbnail");
		return;
	}
	const [source, media] = await Promise.all([
		sourceRepo.findById(mediaSourceId),
		MediaRepository.findById(mediaId),
	]);
	if (
		source?.type !== "local" ||
		!media ||
		media.mediaSourceId !== mediaSourceId
	) {
		throw new Error("Media or local source not found");
	}
	const sourcePath = (source.connectionInfo as { path?: string }).path;
	if (!sourcePath) {
		throw new Error("Local source path is missing");
	}

	const publication = await publicationFor(job, media);
	const originalPath = path.join(sourcePath, media.filePath);
	if (size === THUMBNAIL_SIZE_SMALL) {
		const largePath = getThumbnailPath(
			mediaSourceId,
			mediaId,
			THUMBNAIL_SIZE_LARGE,
		);
		if (
			!(await thumbnailExists(mediaSourceId, mediaId, THUMBNAIL_SIZE_LARGE))
		) {
			await generateThumbnailAtSize(
				originalPath,
				mediaSourceId,
				mediaId,
				THUMBNAIL_SIZE_LARGE,
				publication,
			);
		}
		await generateThumbnailAtSize(
			largePath,
			mediaSourceId,
			mediaId,
			THUMBNAIL_SIZE_SMALL,
			publication,
		);
		return;
	}

	await generateThumbnailAtSize(
		originalPath,
		mediaSourceId,
		mediaId,
		THUMBNAIL_SIZE_LARGE,
		publication,
	);
}

/**
 * Deletes a thumbnail file from the cache.
 * Errors are ignored if the file does not exist (ENOENT).
 * @param {string} mediaId - The ID of the media item whose thumbnail is to be deleted.
 * @returns {Promise<void>} A promise that resolves when the thumbnail has been deleted or not found.
 */
export async function deleteThumbnail(
	mediaSourceId: string,
	mediaId: string,
): Promise<void> {
	for (const size of [THUMBNAIL_SIZE_LARGE, THUMBNAIL_SIZE_SMALL] as const) {
		try {
			await fs.unlink(getThumbnailPath(mediaSourceId, mediaId, size));
		} catch (error: unknown) {
			if ((error as { code?: string }).code !== "ENOENT") {
				throw error;
			}
		}
	}
}

/**
 * Queues all media items from a specified source for processing.
 * Uses the unified processMedia job type.
 * @param {string} mediaSourceId - The ID of the media source.
 * @returns {Promise<number>} A promise that resolves with the number of jobs added to the queue.
 * @throws {Error} If the source is not found or is not a local source.
 */
export async function generateThumbnailsForSource(
	mediaSourceId: string,
	options: { size: ThumbnailSize; missingOnly: boolean },
): Promise<{ count: number; jobId?: string }> {
	const mediaSource = await sourceRepo.findById(mediaSourceId);
	if (mediaSource?.type !== "local") {
		throw new Error("Source not found or not a local source");
	}

	const mediaItems = await MediaRepository.findAllBySourceId(mediaSourceId);
	if (mediaItems.length === 0) {
		return { count: 0 };
	}

	const targets = options.missingOnly
		? await filterMissingThumbnails(mediaSourceId, mediaItems, options.size)
		: mediaItems;
	if (targets.length === 0) {
		return { count: 0 };
	}

	const jobRepo = services.getJobRepository();
	const { queueFixedBatch } = await import("../services/ai-batch-targets");
	const { getExecutor } = await import("../db/executor");
	const fixed = await queueFixedBatch(getExecutor(), {
		kind: "thumbnail",
		mediaSourceId,
		ids: targets.map((t) => t.id),
		size: options.size,
	});
	if (fixed) {
		if (!fixed.total) return { count: 0 };
		notifyJob("job-progress", {
			jobId: fixed.id,
			created: true,
			processed: 0,
			total: fixed.total,
		});
		return { count: fixed.total, jobId: fixed.id };
	}
	const parent = await jobRepo.create({
		type: "thumbnail_generation_parent",
		mediaSourceId,
		status: "in_progress",
		payload: {
			total: targets.length,
			processed: 0,
			failed: 0,
			mediaSourceId,
		},
	});

	notifyJob("job-progress", {
		jobId: parent.id,
		created: true,
		processed: 0,
		total: targets.length,
	});
	let count = 0;
	try {
		for (let index = 0; index < targets.length; index += ENQUEUE_CONCURRENCY) {
			const chunk = targets.slice(index, index + ENQUEUE_CONCURRENCY);
			const created = await Promise.all(
				chunk.map((media) =>
					jobRepo.createIfUnique({
						type: "generate_thumbnail",
						mediaSourceId,
						parentId: parent.id,
						payload: { mediaId: media.id, size: options.size },
					}),
				),
			);
			count += created.filter(Boolean).length;
		}

		const currentProgress = await jobRepo.setBatchTotal(parent.id, count);
		if (count === 0) {
			await finalizeThumbnailParent(parent.id, currentProgress);
			return { count: 0 };
		}
		if (currentProgress.processed + currentProgress.failed >= count) {
			await finalizeThumbnailParent(parent.id, {
				...currentProgress,
				total: count,
			});
		}
		return { count, jobId: parent.id };
	} catch (error) {
		await jobRepo.update(parent.id, { status: "failed" });
		notifyJob("job-failed", {
			jobId: parent.id,
			error: "Thumbnail scheduling failed",
		});
		throw error;
	}
}

async function filterMissingThumbnails(
	mediaSourceId: string,
	mediaItems: Media[],
	size: ThumbnailSize,
): Promise<Media[]> {
	const missing: Media[] = [];
	for (
		let index = 0;
		index < mediaItems.length;
		index += FILE_CHECK_CONCURRENCY
	) {
		const chunk = mediaItems.slice(index, index + FILE_CHECK_CONCURRENCY);
		const results = await Promise.all(
			chunk.map(async (media) => ({
				media,
				exists: await thumbnailExists(mediaSourceId, media.id, size),
			})),
		);
		missing.push(
			...results.filter((result) => !result.exists).map(({ media }) => media),
		);
	}
	return missing;
}

export async function queueThumbnailGeneration(
	mediaSourceId: string,
	mediaId: string,
	size: ThumbnailSize,
): Promise<void> {
	const key = `${mediaSourceId}:${mediaId}:${size}`;
	const existing = thumbnailQueueInFlight.get(key);
	if (existing) {
		await existing;
		return;
	}
	const repo = services.getJobRepository();
	const queued = (
		repo.requestMediaProcessing
			? repo.requestMediaProcessing(mediaSourceId, mediaId, {
					thumbnailOnly: true,
					refresh: true,
				})
			: repo.createIfUnique({
					type: "generate_thumbnail",
					mediaSourceId,
					payload: { mediaId, size },
				})
	)
		.then(() => undefined)
		.finally(() => thumbnailQueueInFlight.delete(key));
	thumbnailQueueInFlight.set(key, queued);
	await queued;
}

export async function processThumbnailGenerationJob(
	job: Job,
	output?: JobOutput,
): Promise<void> {
	const payload = generateThumbnailJobPayloadSchema.assert(job.payload);
	if (!job.mediaSourceId) {
		throw new Error("Thumbnail generation job is missing mediaSourceId");
	}

	try {
		await generateThumbnailForMedia(
			job.mediaSourceId,
			payload.mediaId,
			payload.size,
			output ? job : undefined,
		);
		const source = job.mediaSourceId;
		const notify = () =>
			notifySource(source, "thumbnail-generated", {
				mediaId: payload.mediaId,
				size: payload.size,
				timestamp: new Date().toISOString(),
			});
		notify();
		if (output) {
			if (job.parentId && !readImportBatch(job))
				output.progress = { processed: 1, failed: 0 };
		} else {
			await updateThumbnailParentProgress(job, true);
		}
	} catch (error) {
		if (!output) await updateThumbnailParentProgress(job, false);
		throw error;
	}
}

async function updateThumbnailParentProgress(
	job: Job,
	succeeded: boolean,
): Promise<void> {
	if (!job.parentId) {
		return;
	}
	const jobRepo = services.getJobRepository();
	const progress = await jobRepo.recordBatchChildOutcome(
		job.parentId,
		job.id,
		job.attemptCount ?? 0,
		succeeded ? 1 : 0,
		succeeded ? 0 : 1,
		job.claimToken,
	);
	if (!progress) {
		return;
	}
	notifyJob("job-progress", {
		jobId: job.parentId,
		processed: progress.processed,
		total: progress.total,
	});
	if (progress.processed + progress.failed < progress.total) {
		return;
	}
	await finalizeThumbnailParent(job.parentId, progress);
}

async function finalizeThumbnailParent(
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

// Render both sizes privately. Only the current revision may rename them under the media lock.
export async function stageThumbnails(
	input: string,
	sourceId: string,
	mediaId: string,
	token: string,
) {
	const before = await fs.stat(input);
	const storage = getStorageConfig();
	const large = getThumbnailPath(sourceId, mediaId, THUMBNAIL_SIZE_LARGE);
	const small = getThumbnailPath(sourceId, mediaId, THUMBNAIL_SIZE_SMALL);
	await fs.mkdir(path.dirname(small), { recursive: true });
	const folder = await fs.mkdtemp(
		path.join(path.dirname(large), `.processing-${mediaId}-${token}-`),
	);
	const first = path.join(folder, "large.webp");
	const second = path.join(folder, "small.webp");
	let publishing = false;
	const cleanup = async () => {
		if (publishing)
			await recoverThumbnailPublication(
				path.dirname(large),
				path.basename(folder),
			);
		else await fs.rm(folder, { recursive: true, force: true });
	};
	try {
		// The staging directory is private. Only the journaled publish below
		// exposes the pair, so neither candidate needs its own temporary rename.
		await renderThumbnail(input, first, THUMBNAIL_SIZE_LARGE, storage);
		await renderThumbnail(first, second, THUMBNAIL_SIZE_SMALL, storage);
		if (inputRevision(before) !== inputRevision(await fs.stat(input)))
			throw new Error(
				"Media changed during thumbnail generation; retry the operation",
			);
		await fs.utimes(first, before.atime, before.mtime);
		await fs.utimes(second, before.atime, before.mtime);
		return {
			cleanup,
			publish: async (tx: DrizzleExecutor) => {
				const root = path.dirname(large);
				// A failed publication may still be waiting for its cleanup to acquire the row lock.
				// Resolve its journal before taking a backup, without scanning every cached image.
				const pointer = path.join(root, ".publishing-" + mediaId);
				const previous = await readPointer(pointer);
				if (previous && previous.startsWith(".processing-" + mediaId + "-"))
					await recoverThumbnailPublication(root, previous, false, tx);
				if (inputRevision(before) !== inputRevision(await fs.stat(input)))
					throw new Error("Media changed before thumbnail publication");
				// Retain the inode of each candidate so rollback can never replace
				// a later publication. Store the old pair before either rename.
				for (const [candidate, final] of [
					[first, large],
					[second, small],
				]) {
					try {
						await fs.link(final, candidate + ".old");
					} catch (err) {
						if (!(
							err instanceof Error &&
							"code" in err &&
							err.code === "ENOENT"
						))
							throw err;
					}
					await fs.link(candidate, candidate + ".new");
				}
				const marker = path.join(folder, "publishing");
				await fs.writeFile(marker, path.basename(folder));
				await fs.rm(pointer, { force: true });
				await fs.link(marker, pointer);
				publishing = true;
				await fs.rename(first + ".new", large);
				await fs.rename(second + ".new", small);
			},
		};
	} catch (error) {
		await cleanup();
		throw error;
	}
}

async function readPointer(file: string) {
	return fs.readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
		if (error.code !== "ENOENT") throw error;
		return undefined;
	});
}
// The DB commit records which pair won. On recovery, compare file identities
// under the same row lock as publication before undoing an interrupted attempt.
export async function recoverThumbnailPublication(
	root: string,
	name: string,
	startup = false,
	locked?: DrizzleExecutor,
) {
	const match =
		/^\.processing-([a-f0-9-]{36})-([a-f0-9-]{36})-[a-zA-Z0-9]{6}$/i.exec(name);
	if (!match) return;
	const [, mediaId, token] = match;
	const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
	if (!uuid.test(mediaId) || !uuid.test(token)) return;
	const folder = path.join(root, name);
	const { mediaProcessingStates: states } =
		await import("@solid-imager/db/schema");
	const { and, eq } = await import("drizzle-orm");
	const { getExecutor } = await import("../db/executor");
	const stat = async (file: string) =>
		fs.lstat(file, { bigint: true }).catch((err: NodeJS.ErrnoException) => {
			if (err.code !== "ENOENT") throw err;
			return undefined;
		});
	if (!(await stat(folder))?.isDirectory()) return;
	const restore = async (tx: DrizzleExecutor) => {
		const [row] = await tx
			.select({ published: states.thumbnailToken, claim: states.claimToken })
			.from(states)
			.where(and(eq(states.mediaId, mediaId), eq(states.taskKind, "thumbnail")))
			.for("update");
		const marker = await stat(path.join(folder, "publishing"));
		if (startup && !marker && row?.claim === token) return;
		if (row && marker && row.published !== token) {
			for (const [candidate, final] of [
				["large.webp", path.join(root, mediaId + ".webp")],
				["small.webp", path.join(root, "256", mediaId + ".webp")],
			]) {
				const staged = path.join(folder, candidate);
				const original = await stat(staged),
					current = await stat(final);
				if (
					!original?.isFile() ||
					!current?.isFile() ||
					original.dev !== current.dev ||
					original.ino !== current.ino
				)
					continue;
				if ((await stat(staged + ".old"))?.isFile())
					await fs.rename(staged + ".old", final);
				else await fs.unlink(final);
			}
		}
		const pointer = path.join(root, ".publishing-" + mediaId);
		if ((await readPointer(pointer)) === name)
			await fs.rm(pointer, { force: true });
		await fs.rm(folder, { recursive: true, force: true });
	};
	if (locked) await restore(locked);
	else await getExecutor().transaction(restore);
}
