import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import path from "node:path";
import { medias, mediaSources } from "@solid-imager/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { notifySource } from "../events/state-notifications";
import { getContentTypeFromExtension } from "@solid-imager/core/media/files";
import { localConnectionSchema } from "@solid-imager/core/sources";
import type { ThumbnailSize } from "@solid-imager/core/thumbnails";
import {
	getThumbnailPath,
	queueThumbnailGeneration,
	THUMBNAIL_SIZE_LARGE,
	THUMBNAIL_SIZE_SMALL,
} from "../jobs/thumbnails";
import { matchesEntityTag } from "../http/media-file-response";
import { logger } from "../logger";
import { resolveSafePath } from "../storage/server-media-storage";
import { nodeStreamToWebReadable } from "../utils/stream-utils";

type FileGenerationStats = {
	dev: bigint;
	ino: bigint;
	size: bigint;
	mtimeNs: bigint;
	ctimeNs: bigint;
};

/** Identifies the bytes an open descriptor points at. */
function fileGeneration(stats: FileGenerationStats): string {
	return [stats.dev, stats.ino, stats.size, stats.mtimeNs]
		.map((part) => part.toString())
		.join("-");
}

function fileRevision(stats: FileGenerationStats): string {
	return `"${[stats.dev, stats.ino, stats.size, stats.mtimeNs, stats.ctimeNs]
		.map((part) => part.toString(16))
		.join("-")}"`;
}

/** Thumbnails carry the source generation as their mtime, so both parts move together. */
function thumbnailRevision(stats: { mtime: Date; size: number }): string {
	return `"${Math.trunc(stats.mtime.getTime()).toString(16)}-${stats.size.toString(16)}"`;
}

/**
 * Passes bytes through untouched and runs a final check before the body ends.
 * A failure errors the body, so a reader never accepts bytes from two
 * generations as one complete response. The identity excludes ctime because
 * replacing the path (atomic rename) legitimately bumps it on the old inode.
 */
function guardFileGeneration(
	source: ReadableStream<Uint8Array>,
	finalize: () => Promise<void>,
): ReadableStream<Uint8Array> {
	const reader = source.getReader();
	let settled = false;
	const settle = async () => {
		if (settled) return;
		settled = true;
		await finalize();
	};
	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				const result = await reader.read();
				if (result.done) {
					await settle();
					controller.close();
					return;
				}
				controller.enqueue(result.value);
			} catch (error) {
				await settle().catch(() => undefined);
				controller.error(error);
			}
		},
		async cancel(reason) {
			await reader.cancel(reason).catch(() => undefined);
			await settle().catch(() => undefined);
		},
	});
}

export async function readOriginalMediaFile(sourceId: string, mediaId: string) {
	const [media] = await db
		.select({
			filePath: medias.filePath,
			fileName: medias.fileName,
			modifiedAt: medias.modifiedAt,
			sourceType: mediaSources.type,
			connectionInfo: mediaSources.connectionInfo,
		})
		.from(medias)
		.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
		.where(and(eq(medias.id, mediaId), eq(medias.mediaSourceId, sourceId)));
	if (!media) {
		return { error: "NOT_FOUND", message: "Media not found" } as const;
	}
	if (media.sourceType !== "local") {
		return { error: "BAD_REQUEST", message: "Invalid media source" } as const;
	}
	const connection = localConnectionSchema.assert(media.connectionInfo);
	const filePath = resolveSafePath(connection.path, media.filePath);
	const handle = await open(
		filePath,
		constants.O_RDONLY | constants.O_NONBLOCK,
	).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return;
		throw error;
	});
	if (!handle) {
		return { error: "NOT_FOUND", message: "File not found on disk" } as const;
	}

	try {
		const stats = await handle.stat({ bigint: true });
		if (!stats.isFile()) {
			await handle.close();
			return { error: "NOT_FOUND", message: "File not found on disk" } as const;
		}
		const size = Number(stats.size);
		const diskModifiedAt = Number(stats.mtimeNs / 1_000_000n);
		const modifiedAt = media.modifiedAt.getTime();
		if (diskModifiedAt !== modifiedAt) {
			// A scan or watcher can update the row while the original is being opened.
			await db
				.update(medias)
				.set({ modifiedAt: new Date(diskModifiedAt), fileSize: size })
				.where(
					and(
						eq(medias.id, mediaId),
						eq(medias.mediaSourceId, sourceId),
						eq(medias.filePath, media.filePath),
						sql`date_trunc('milliseconds', ${medias.modifiedAt}) = ${media.modifiedAt.toISOString()}::timestamp`,
					),
				)
				.returning({ id: medias.id })
				.then((updated) => {
					if (!updated.length) return;
					notifySource(sourceId, "media-changed", {
						mediaSourceId: sourceId,
						mediaId,
						filePath: media.filePath,
					});
					// The new generation invalidates both cached sizes, and the next
					// thumbnail request must be able to serve bytes that match it.
					for (const thumbnailSize of [
						THUMBNAIL_SIZE_LARGE,
						THUMBNAIL_SIZE_SMALL,
					]) {
						void queueThumbnailGeneration(
							sourceId,
							mediaId,
							thumbnailSize,
						).catch((err) =>
							logger.warn(
								{ err, mediaId, size: thumbnailSize },
								"Failed to queue thumbnail regeneration",
							),
						);
					}
				})
				.catch((err) =>
					logger.warn(
						{ err, mediaId },
						"Failed to reconcile original file modification time",
					),
				);
		}
		const generation = fileGeneration(stats);
		const etag = fileRevision(stats);
		return {
			file: {
				size,
				stream: (range?: { start: number; end: number }) => {
					const source = nodeStreamToWebReadable(
						handle.createReadStream({ ...range, autoClose: false }),
					);
					return guardFileGeneration(source, async () => {
						try {
							// An external writer can rewrite the same inode in place, which
							// keeps the descriptor valid but changes the bytes. Detect it
							// instead of finishing a response that mixes generations.
							const latest = await handle.stat({ bigint: true });
							if (fileGeneration(latest) !== generation) {
								throw new Error("Media changed while it was being streamed");
							}
						} finally {
							await handle.close().catch(() => undefined);
						}
					});
				},
			},
			close: () => handle.close(),
			filePath,
			contentType: getContentTypeFromExtension(media.fileName),
			revision: { etag },
		};
	} catch (error) {
		await handle.close();
		throw error;
	}
}

/** Offload only files reachable through the operator's shared, read-only mount. */
export async function mediaAccelerationPath(
	filePath: string,
	enabled: boolean,
) {
	const root = process.env.NGINX_MEDIA_ROOT;
	if (!root || !enabled) return;
	const resolved = await realpath(filePath).catch(() => undefined);
	if (!resolved) return;
	const relative = path.relative(path.resolve(root), resolved);
	if (
		!relative ||
		relative === ".." ||
		relative.startsWith(`..${path.sep}`) ||
		path.isAbsolute(relative)
	)
		return;
	return (
		"/_solid-imager-files/" +
		relative.split(path.sep).map(encodeURIComponent).join("/")
	);
}

// Clustering snapshots store either ISO instants or PostgreSQL modified_at::text.
// The latter is a UTC timestamp without a zone, regardless of the server's TZ.
const SNAPSHOT_TIMESTAMP =
	/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?)(Z|[+-]\d{2}:\d{2})?$/;

function thumbnailGeneration(key: string | undefined) {
	if (!key) return;
	if (/^-?\d+$/.test(key)) {
		const value = Number(key);
		if (Number.isSafeInteger(value)) return { time: value, immutable: true };
		return;
	}
	const match = SNAPSHOT_TIMESTAMP.exec(key);
	if (!match) return;
	const [, date, time, zone] = match;
	const value = Date.parse(`${date}T${time}${zone ?? "Z"}`);
	if (Number.isFinite(value)) return { time: value, immutable: false };
}

export async function readMediaThumbnail(
	sourceId: string,
	mediaId: string,
	size: ThumbnailSize = THUMBNAIL_SIZE_LARGE,
	cacheKey?: string,
	accelerate = false,
	ifNoneMatch?: string,
) {
	const filePath = getThumbnailPath(sourceId, mediaId, size);
	const file = Bun.file(filePath);
	const stats = await file.stat().catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return undefined;
		throw error;
	});
	if (stats) {
		const accelerationPath = await mediaAccelerationPath(filePath, accelerate);
		const generation = thumbnailGeneration(cacheKey);
		// Imported files can be newer than their DB timestamp. Allow 1 ms
		// for filesystem rounding and revalidate opaque keys without queueing.
		const stale = generation && stats.mtime.getTime() < generation.time - 1;
		if (stale) {
			// Heal the cache instead of freezing an older generation under the new URL.
			void queueThumbnailGeneration(sourceId, mediaId, size).catch((error) =>
				logger.warn(
					{ err: error, mediaId, mediaSourceId: sourceId, size },
					"Failed to queue stale thumbnail regeneration",
				),
			);
		}
		const headers = {
			"cache-control":
				cacheKey === undefined
					? "private, max-age=300"
					: generation?.immutable && !stale
						? "private, max-age=31536000, immutable"
						: "private, no-cache",
			"content-type": "image/webp",
			etag: thumbnailRevision(stats),
		} as const;
		// nginx is configured with `etag off`, so this response is the only
		// validator a revalidating request can be matched against.
		if (ifNoneMatch && matchesEntityTag(ifNoneMatch, headers.etag)) {
			return {
				status: 304,
				headers: {
					"cache-control": headers["cache-control"],
					etag: headers.etag,
				},
			} as const;
		}
		return {
			status: 200,
			headers,
			body: accelerationPath ? new Blob().stream() : file.stream(),
			accelerationPath,
		} as const;
	}

	// A grid can still have requests in flight after the source and its cache
	// were removed. Only schedule work for media still owned by this source.
	const [owner] = await db
		.select({ id: medias.id })
		.from(medias)
		.where(and(eq(medias.id, mediaId), eq(medias.mediaSourceId, sourceId)));
	if (!owner)
		return { error: "NOT_FOUND", message: "Media not found" } as const;

	void queueThumbnailGeneration(sourceId, mediaId, size).catch((error) =>
		logger.error(
			{ err: error, mediaId, mediaSourceId: sourceId, size },
			"Failed to queue on-demand thumbnail generation",
		),
	);
	if (size === THUMBNAIL_SIZE_SMALL) {
		const fallback = Bun.file(
			getThumbnailPath(sourceId, mediaId, THUMBNAIL_SIZE_LARGE),
		);
		const fallbackStats = await fallback
			.stat()
			.catch((error: NodeJS.ErrnoException) => {
				if (error.code === "ENOENT") return undefined;
				throw error;
			});
		if (fallbackStats) {
			const etag = thumbnailRevision(fallbackStats);
			if (ifNoneMatch && matchesEntityTag(ifNoneMatch, etag)) {
				return {
					status: 304,
					headers: { "cache-control": "private, max-age=30", etag },
				} as const;
			}
			return {
				status: 200,
				headers: {
					"cache-control": "private, max-age=30",
					"content-type": "image/webp",
					"x-thumbnail-fallback": "512",
					etag,
				},
				body: fallback.stream(),
			} as const;
		}
	}

	// The client retries this transient state while the generation job runs.
	return { status: 204, headers: { "cache-control": "no-store" } } as const;
}
