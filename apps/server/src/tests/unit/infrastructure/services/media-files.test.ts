import { mkdtemp, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { createMediaFileResponse } from "@solid-imager/backend/http/media-file-response";
import {
	getThumbnailPath,
	queueThumbnailGeneration,
} from "@solid-imager/backend/jobs/thumbnails";
import {
	readMediaThumbnail,
	readOriginalMediaFile,
} from "@solid-imager/backend/services/media-files";

const { findMedia, updateMedia, notifySource } = vi.hoisted(() => ({
	findMedia: vi.fn(),
	updateMedia: vi.fn(),
	notifySource: vi.fn(),
}));

vi.mock("@solid-imager/backend/db", () => ({
	db: {
		select: () => ({
			from: () => ({
				where: findMedia,
				innerJoin: () => ({ where: findMedia }),
			}),
		}),
		update: () => ({
			set: updateMedia,
		}),
	},
}));
vi.mock("@solid-imager/backend/events/state-notifications", () => ({
	notifySource,
}));
vi.mock("@solid-imager/backend/jobs/thumbnails", () => ({
	getThumbnailPath: vi.fn(),
	queueThumbnailGeneration: vi.fn(async () => undefined),
	THUMBNAIL_SIZE_SMALL: 256,
	THUMBNAIL_SIZE_LARGE: 512,
}));

it("does not enqueue thumbnail work for a deleted source", async () => {
	const directory = await mkdtemp(path.join(os.tmpdir(), "si-removed-"));
	try {
		vi.mocked(getThumbnailPath).mockReturnValueOnce(
			path.join(directory, "absent.webp"),
		);
		findMedia.mockResolvedValueOnce([]);
		expect(
			await readMediaThumbnail(crypto.randomUUID(), crypto.randomUUID()),
		).toMatchObject({ error: "NOT_FOUND" });
		expect(queueThumbnailGeneration).not.toHaveBeenCalled();
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

it("pins range bytes to their ETag and repairs mtime after an unobserved replacement", async () => {
	const directory = await mkdtemp(path.join(os.tmpdir(), "si-original-"));
	const fileName = "original.png";
	const file = path.join(directory, fileName);
	const replacement = path.join(directory, "replacement.png");
	const sourceId = "11111111-1111-4111-8111-111111111111";
	const mediaId = "22222222-2222-4222-8222-222222222222";
	let close: (() => Promise<void>) | undefined;
	try {
		await writeFile(file, "previous");
		const oldMtime = new Date("2026-01-01T00:00:01.000Z");
		const newMtime = new Date("2026-01-01T00:00:02.000Z");
		await utimes(file, oldMtime, oldMtime);
		await writeFile(replacement, "replacement");
		await utimes(replacement, newMtime, newMtime);
		findMedia.mockResolvedValue([
			{
				filePath: fileName,
				fileName,
				sourceType: "local",
				connectionInfo: { path: directory },
				modifiedAt: (await stat(file)).mtime,
			},
		]);
		updateMedia.mockReturnValue({
			where: () => ({
				returning: async () => [{ id: mediaId }],
			}),
		});

		const previous = await readOriginalMediaFile(sourceId, mediaId);
		if (previous.error) throw new Error(previous.message);
		close = previous.close;
		expect(updateMedia).not.toHaveBeenCalled();
		await rename(replacement, file);

		const request = {
			method: "GET",
			headers: new Headers({
				Range: "bytes=0-3",
				"If-Range": previous.revision.etag,
			}),
		};
		const partial = createMediaFileResponse(
			request,
			previous.file,
			previous.contentType,
			previous.revision,
		);
		expect(partial.status).toBe(206);
		expect(await partial.text()).toBe("prev");
		await close();

		const current = await readOriginalMediaFile(sourceId, mediaId);
		if (current.error) throw new Error(current.message);
		close = current.close;
		expect(updateMedia).toHaveBeenCalledExactlyOnceWith({
			fileSize: "replacement".length,
			modifiedAt: newMtime,
		});
		expect(notifySource).toHaveBeenCalledWith(sourceId, "media-changed", {
			mediaSourceId: sourceId,
			mediaId,
			filePath: fileName,
		});
		// The reconciled generation cannot keep serving the previous thumbnails.
		expect(queueThumbnailGeneration).toHaveBeenCalledWith(
			sourceId,
			mediaId,
			512,
		);
		expect(queueThumbnailGeneration).toHaveBeenCalledWith(
			sourceId,
			mediaId,
			256,
		);
		const full = createMediaFileResponse(
			request,
			current.file,
			current.contentType,
			current.revision,
		);
		expect(full.status).toBe(200);
		expect(await full.text()).toBe("replacement");
	} finally {
		await close?.();
		await rm(directory, { recursive: true, force: true });
	}
});

it("aborts a body when an external writer rewrites the open inode", async () => {
	const directory = await mkdtemp(path.join(os.tmpdir(), "si-original-"));
	const fileName = "video.bin";
	const file = path.join(directory, fileName);
	const sourceId = "33333333-3333-4333-8333-333333333333";
	const mediaId = "44444444-4444-4444-8444-444444444444";
	let close: (() => Promise<void>) | undefined;
	try {
		const megabytes = 2 * 1024 * 1024;
		await writeFile(file, Buffer.alloc(megabytes, "a"));
		// Keep the stored and descriptor timestamps identical even on sub-ms filesystems.
		const original = new Date("2026-01-01T00:00:01.000Z");
		await utimes(file, original, original);
		findMedia.mockResolvedValue([
			{
				filePath: fileName,
				fileName,
				sourceType: "local",
				connectionInfo: { path: directory },
				modifiedAt: original,
			},
		]);
		const media = await readOriginalMediaFile(sourceId, mediaId);
		if (media.error) throw new Error(media.message);
		close = media.close;
		expect(updateMedia).not.toHaveBeenCalled();

		const response = createMediaFileResponse(
			{
				method: "GET",
				headers: new Headers({
					Range: `bytes=0-${megabytes - 1}`,
					"If-Range": media.revision.etag,
				}),
			},
			media.file,
			media.contentType,
			media.revision,
		);
		expect(response.status).toBe(206);
		const reader = response.body?.getReader();
		if (!reader) throw new Error("Expected a streamed body");
		await reader.read();
		// Same length, same inode: the descriptor stays valid but the bytes move.
		await writeFile(file, Buffer.alloc(megabytes, "b"));
		const rewritten = new Date("2030-01-01T00:00:00.000Z");
		await utimes(file, rewritten, rewritten);

		let failure: unknown;
		try {
			while (!(await reader.read()).done) {
				// drain the rest of the body
			}
		} catch (error) {
			failure = error;
		}
		expect(failure).toBeInstanceOf(Error);
	} finally {
		await close?.();
		await rm(directory, { recursive: true, force: true });
	}
});

async function readExistingThumbnail(
	...args: Parameters<typeof readMediaThumbnail>
) {
	const result = await readMediaThumbnail(...args);
	if (result.error) throw new Error(result.message);
	return result;
}

it("only marks a thumbnail immutable when it serves the requested generation", async () => {
	const directory = await mkdtemp(path.join(os.tmpdir(), "si-thumbnail-"));
	const thumbnail = path.join(directory, "thumb.webp");
	const sourceId = "55555555-5555-4555-8555-555555555555";
	const mediaId = "66666666-6666-4666-8666-666666666666";
	try {
		await writeFile(thumbnail, "thumbnail");
		const generation = new Date("2026-02-03T04:05:06.007Z");
		await utimes(thumbnail, generation, generation);
		vi.mocked(getThumbnailPath).mockReturnValue(thumbnail);
		const stats = await stat(thumbnail);
		const cacheKey = String(generation.getTime());

		const current = await readExistingThumbnail(
			sourceId,
			mediaId,
			512,
			cacheKey,
		);
		expect(current.headers["cache-control"]).toBe(
			"private, max-age=31536000, immutable",
		);
		expect(current.headers.etag).toBe(
			`"${Math.trunc(stats.mtime.getTime()).toString(16)}-${stats.size.toString(16)}"`,
		);
		expect(queueThumbnailGeneration).not.toHaveBeenCalled();

		const snapshot = await readExistingThumbnail(
			sourceId,
			mediaId,
			512,
			generation.toISOString(),
		);
		expect(snapshot.headers["cache-control"]).toBe("private, no-cache");
		expect(queueThumbnailGeneration).not.toHaveBeenCalled();

		for (const key of [
			"snapshot-v2",
			"2026-02-04",
			"2026-02-03T04:05:08Z-extra",
		]) {
			const opaque = await readExistingThumbnail(sourceId, mediaId, 512, key);
			expect(opaque.headers["cache-control"]).toBe("private, no-cache");
		}
		expect(queueThumbnailGeneration).not.toHaveBeenCalled();

		for (const key of [
			"2026-02-03T04:05:07.007Z",
			"2026-02-03 04:05:07",
			"2026-02-03 04:05:06.009123",
			"2026-02-03T13:05:07+09:00",
		]) {
			const old = await readExistingThumbnail(
				sourceId,
				mediaId,
				512,
				key,
				false,
				current.headers.etag,
			);
			expect(old.status).toBe(304);
			expect(old.headers["cache-control"]).toBe("private, no-cache");
			expect(queueThumbnailGeneration).toHaveBeenCalledExactlyOnceWith(
				sourceId,
				mediaId,
				512,
			);
			vi.mocked(queueThumbnailGeneration).mockClear();
		}

		const stale = await readExistingThumbnail(
			sourceId,
			mediaId,
			512,
			String(generation.getTime() + 1_000),
		);
		expect(stale.headers["cache-control"]).toBe("private, no-cache");
		expect(queueThumbnailGeneration).toHaveBeenCalledWith(
			sourceId,
			mediaId,
			512,
		);

		// Imports and copies keep a DB modifiedAt older than the written file, so a
		// thumbnail that is newer than the key is still the current generation.
		vi.mocked(queueThumbnailGeneration).mockClear();
		const copied = await readExistingThumbnail(
			sourceId,
			mediaId,
			512,
			String(generation.getTime() - 1_000),
		);
		expect(copied.headers["cache-control"]).toBe(
			"private, max-age=31536000, immutable",
		);
		expect(queueThumbnailGeneration).not.toHaveBeenCalled();

		// nginx no longer adds its own ETag, so the app must answer revalidation.
		const revalidated = await readExistingThumbnail(
			sourceId,
			mediaId,
			512,
			cacheKey,
			false,
			current.headers.etag,
		);
		expect(revalidated.status).toBe(304);
		expect("etag" in revalidated.headers).toBe(true);
		const changed = await readExistingThumbnail(
			sourceId,
			mediaId,
			512,
			cacheKey,
			false,
			'"stale"',
		);
		expect(changed.status).toBe(200);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
