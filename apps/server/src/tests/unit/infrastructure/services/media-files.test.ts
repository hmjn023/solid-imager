import { mkdtemp, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { createMediaFileResponse } from "~/infrastructure/http/media-file-response";
import { readOriginalMediaFile } from "~/infrastructure/services/media-files";

const { findMedia, updateMedia, notifySource } = vi.hoisted(() => ({
	findMedia: vi.fn(),
	updateMedia: vi.fn(),
	notifySource: vi.fn(),
}));

vi.mock("~/infrastructure/db", () => ({
	db: {
		select: () => ({
			from: () => ({ innerJoin: () => ({ where: findMedia }) }),
		}),
		update: () => ({
			set: updateMedia,
		}),
	},
}));
vi.mock("~/infrastructure/events/state-notifications", () => ({
	notifySource,
}));
vi.mock("~/infrastructure/jobs/thumbnails", () => ({
	getThumbnailPath: vi.fn(),
	queueThumbnailGeneration: vi.fn(),
	THUMBNAIL_SIZE_SMALL: 256,
	THUMBNAIL_SIZE_LARGE: 512,
}));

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
