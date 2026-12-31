import { uuidSchema } from "@solid-imager/core/primitives";
import type { DrizzleExecutor } from "@solid-imager/db";
import type { Stats } from "node:fs";
import fs from "node:fs/promises";

import path from "node:path";
import { type ThumbnailSize } from "@solid-imager/core/thumbnails";

import type { Media } from "@solid-imager/core/media";
import { notifyJob } from "../events/state-notifications";
import { ImageProcessor } from "../processing/image-processor";
import { MediaRepository, DrizzleSourceRepository } from "../db/repositories";
import { resolveThumbnailDirectory } from "../runtime-paths";
import { services } from "../service-registry";

const sourceRepo = DrizzleSourceRepository;

const DEFAULT_THUMBNAIL_DIR = ".cache/thumbnails";
export const THUMBNAIL_SIZE_SMALL = 256 as const;
export const THUMBNAIL_SIZE_LARGE = 512 as const;
const DEFAULT_THUMBNAIL_SIZE = THUMBNAIL_SIZE_LARGE;
const DEFAULT_THUMBNAIL_QUALITY = 80;

const FILE_CHECK_CONCURRENCY = 50;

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

function inputRevision(stats: Stats): string {
	return [stats.dev, stats.ino, stats.size, stats.mtimeMs, stats.ctimeMs].join(
		":",
	);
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

	const { queueFixedBatch } = await import("../services/ai-batch-targets");
	const { getExecutor } = await import("../db/executor");
	const fixed = await queueFixedBatch(getExecutor(), {
		kind: "thumbnail",
		mediaSourceId,
		ids: targets.map((t) => t.id),
		size: options.size,
	});
	if (!fixed.total) return { count: 0 };
	notifyJob("job-progress", {
		jobId: fixed.id,
		created: true,
		processed: 0,
		total: fixed.total,
	});
	return { count: fixed.total, jobId: fixed.id };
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
	const queued = import("./media-tasks")
		.then(({ requestMediaProcessing }) =>
			requestMediaProcessing(mediaSourceId, mediaId, {
				thumbnailOnly: true,
				refresh: true,
			}),
		)
		.then(() => undefined)
		.finally(() => thumbnailQueueInFlight.delete(key));
	thumbnailQueueInFlight.set(key, queued);
	await queued;
}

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
