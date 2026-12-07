import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import path from "node:path";
import { medias, mediaSources } from "@solid-imager/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { db } from "~/infrastructure/db";
import { notifySource } from "~/infrastructure/events/state-notifications";
import { getContentTypeFromExtension } from "@solid-imager/core/media/files";
import { localConnectionSchema } from "@solid-imager/core/sources";
import type { ThumbnailSize } from "@solid-imager/core/thumbnails";
import {
	getThumbnailPath,
	queueThumbnailGeneration,
	THUMBNAIL_SIZE_LARGE,
	THUMBNAIL_SIZE_SMALL,
} from "~/infrastructure/jobs/thumbnails";
import { logger } from "~/infrastructure/logger";
import { resolveSafePath } from "~/infrastructure/storage/server-media-storage";
import { nodeStreamToWebReadable } from "~/infrastructure/utils/stream-utils";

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
	const connection = localConnectionSchema.parse(media.connectionInfo);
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
					if (updated.length)
						notifySource(sourceId, "media-changed", {
							mediaSourceId: sourceId,
							mediaId,
							filePath: media.filePath,
						});
				})
				.catch((err) =>
					logger.warn(
						{ err, mediaId },
						"Failed to reconcile original file modification time",
					),
				);
		}
		const etag =
			'"' +
			[stats.dev, stats.ino, stats.size, stats.mtimeNs, stats.ctimeNs]
				.map((part) => part.toString(16))
				.join("-") +
			'"';
		return {
			file: {
				size,
				stream: (range?: { start: number; end: number }) =>
					nodeStreamToWebReadable(
						handle.createReadStream({ ...range, autoClose: true }),
					),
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

export async function readMediaThumbnail(
	sourceId: string,
	mediaId: string,
	size: ThumbnailSize = THUMBNAIL_SIZE_LARGE,
	cacheKey?: string,
	accelerate = false,
) {
	const filePath = getThumbnailPath(sourceId, mediaId, size);
	const file = Bun.file(filePath);
	if (await file.exists()) {
		const accelerationPath = await mediaAccelerationPath(filePath, accelerate);
		return {
			status: 200,
			headers: {
				"cache-control":
					cacheKey === undefined
						? "private, max-age=300"
						: "private, max-age=31536000, immutable",
				"content-type": "image/webp",
			},
			body: accelerationPath ? new Blob().stream() : file.stream(),
			accelerationPath,
		} as const;
	}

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
		if (await fallback.exists()) {
			return {
				status: 200,
				headers: {
					"cache-control": "private, max-age=30",
					"content-type": "image/webp",
					"x-thumbnail-fallback": "512",
				},
				body: fallback.stream(),
			} as const;
		}
	}

	// The client retries this transient state while the generation job runs.
	return { status: 204, headers: { "cache-control": "no-store" } } as const;
}
