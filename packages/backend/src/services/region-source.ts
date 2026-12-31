import { eq, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { realpath, stat, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import { localConnectionSchema } from "@solid-imager/core/sources";
import type {
	RegionRef,
	DetectAndCropResponse,
} from "@solid-imager/core/tagging";
import {
	assertRegion,
	lockRegionSource,
	recordDetections,
} from "@solid-imager/db";
import {
	medias,
	mediaSources,
	mediaRelationsTable,
} from "@solid-imager/db/schema";
import sharp from "sharp";

import { requestMediaProcessing } from "../jobs/media-tasks";
import { notifySource } from "../events/state-notifications";
import { db } from "../db";

async function lookupRegionMedia(
	mediaId: string,
	executor: Pick<typeof db, "select"> = db,
) {
	const [media] = await executor
		.select({
			mediaType: medias.mediaType,
			sourceType: mediaSources.type,
			connectionInfo: mediaSources.connectionInfo,
			filePath: medias.filePath,
			mediaSourceId: medias.mediaSourceId,
			modifiedAt: medias.modifiedAt,
			exactModifiedAt: sql<string>`${medias.modifiedAt}::text`,
		})
		.from(medias)
		.innerJoin(mediaSources, eq(medias.mediaSourceId, mediaSources.id))
		.where(eq(medias.id, mediaId));
	if (!media || media.mediaType !== "image") throw new Error("Image required");
	if (media.sourceType !== "local") throw new Error("Local source required");
	return {
		...media,
		mediaId,
		path: localConnectionSchema.assert(media.connectionInfo).path,
	};
}

export async function regionSource(
	mediaId: string,
	executor: Pick<typeof db, "select"> = db,
) {
	return inspectOriginal(await lookupRegionMedia(mediaId, executor));
}

export async function regionBackupSource(mediaId: string) {
	// Only the original is optional. Propagate database and configuration failures.
	const media = await lookupRegionMedia(mediaId);
	return inspectOriginal(media).catch(() => null);
}

export async function originalDigest(path: string) {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(path)) {
		if (!Buffer.isBuffer(chunk)) throw new Error("Invalid image stream");
		hash.update(chunk);
	}
	return hash.digest("hex");
}

async function originalPath(media: { path: string; filePath: string }) {
	const root = await realpath(media.path);
	const fullPath = await realpath(path.resolve(root, media.filePath));
	const relative = path.relative(root, fullPath);
	if (
		relative === ".." ||
		relative.startsWith(".." + path.sep) ||
		path.isAbsolute(relative)
	)
		throw new Error("Outside media source");
	return { root, fullPath };
}

type Original = Pick<
	Awaited<ReturnType<typeof lookupRegionMedia>>,
	| "path"
	| "filePath"
	| "mediaId"
	| "mediaSourceId"
	| "modifiedAt"
	| "exactModifiedAt"
>;

// Only list scans reuse digest verification. Approval, edits, and publication
// always read the original. ctime changes even when a writer restores mtime.
const verified = new Map<string, string>();
export async function matchesRegionCheckpoint(
	media: Original,
	revision: string,
	mode: "list" | "detect",
) {
	const paths = await originalPath(media);
	const file = await stat(paths.fullPath, { bigint: true });
	const key = JSON.stringify([
		paths.fullPath,
		media.exactModifiedAt,
		revision,
		String(file.dev),
		String(file.ino),
		String(file.ctimeNs),
		String(file.mtimeNs),
		String(file.size),
	]);
	if (mode === "list" && verified.get(media.mediaId) === key) return true;
	const current = await inspectOriginal(media, paths);
	if (current.revision !== revision) return false;
	if (verified.size >= 50000) {
		const oldest = verified.keys().next();
		if (!oldest.done) verified.delete(oldest.value);
	}
	verified.set(media.mediaId, key);
	return true;
}

async function inspectOriginal(
	media: Original,
	paths?: Awaited<ReturnType<typeof originalPath>>,
) {
	const { mediaId } = media;
	const { root, fullPath } = paths ?? (await originalPath(media));
	const file = await stat(fullPath);
	// Match the browser's displayed axes for region coordinates, including mirrored EXIF orientations.
	const {
		autoOrient: { width, height },
		orientation,
	} = await sharp(fullPath).metadata();
	// Older, metadata-only revisions intentionally stay stale: their original bytes cannot be verified.
	const digest = await originalDigest(fullPath);
	const revision = createHash("sha256")
		.update(
			JSON.stringify([
				media.exactModifiedAt,
				file.mtimeMs,
				file.size,
				digest,
				width,
				height,
			]),
		)
		.digest("hex");
	return {
		mediaId,
		mediaSourceId: media.mediaSourceId,
		filePath: media.filePath,
		modifiedAt: media.modifiedAt,
		exactModifiedAt: media.exactModifiedAt,
		root,
		fullPath,
		orientation,
		width,
		height,
		revision,
		digest,
	};
}
type Source = Awaited<ReturnType<typeof regionSource>>;
export async function verifySource(
	source: Source,
	executor: Pick<typeof db, "select"> = db,
) {
	const current = await regionSource(source.mediaId, executor);
	if (
		current.revision !== source.revision ||
		current.fullPath !== source.fullPath
	)
		throw new Error("Image changed");
}
export async function savePersonBoxes(
	source: Source,
	detections: Parameters<typeof recordDetections>[2],
	remote: boolean,
	executor: Parameters<typeof recordDetections>[0] = db,
) {
	await verifySource(source, executor);
	return recordDetections(
		executor,
		source,
		detections,
		remote ? "remote-person" : "dghs-person-m",
		remote ? "unreported" : "v1.1",
	);
}
export async function saveDetections(
	source: Source,
	result: DetectAndCropResponse,
	remote: boolean,
) {
	const ids = await savePersonBoxes(source, result.detections, remote);
	return {
		detections: result.detections.map((item, i) => ({
			...item,
			regionId: ids[i],
		})),
	};
}
export async function materialize(
	source: Source,
	input: RegionRef & { transparent: boolean },
	crop: DetectAndCropResponse["detections"][number],
) {
	const fileName = `crop-${crypto.randomUUID()}.${crop.format}`;
	const target = path.join(source.root, fileName);
	const bytes = Buffer.from(crop.imageBase64, "base64");
	await writeFile(target, bytes, { flag: "wx" });
	let saved: { mediaId: string };
	try {
		const file = await stat(target);
		saved = await db.transaction(async (tx) => {
			await lockRegionSource(tx, source);
			await assertRegion(tx, source, input);
			const attributes = {
				width: crop.width,
				height: crop.height,
				fileSize: file.size,
				modifiedAt: file.mtime,
			};
			const [child] = await tx
				.insert(medias)
				.values({
					mediaSourceId: source.mediaSourceId,
					filePath: fileName,
					fileName,
					mediaType: "image",
					...attributes,
				})
				// The source watcher may have registered this file while we waited for the lock.
				.onConflictDoUpdate({
					target: [medias.mediaSourceId, medias.filePath],
					set: attributes,
				})
				.returning({ mediaId: medias.id });
			await tx.insert(mediaRelationsTable).values({
				parentMediaId: source.mediaId,
				childMediaId: child.mediaId,
				relationType: "derivative",
				metadata: {
					regionId: input.id,
					revision: input.revision,
					bbox: crop.bbox,
					transparent: input.transparent,
				},
			});
			await requestMediaProcessing(source.mediaSourceId, child.mediaId, {}, tx);
			return child;
		});
	} catch (error) {
		await unlink(target);
		throw error;
	}
	notifySource(source.mediaSourceId, "media-added", {
		mediaId: saved.mediaId,
		filePath: fileName,
	});
	return saved;
}
