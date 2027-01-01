import { expect, it, vi } from "vitest";
import type {
	PixivArtwork,
	PixivSearchResult,
} from "@solid-imager/core/external-viewer";
import type { DownloadItem } from "@solid-imager/core/media";
import { createPixivBatch } from "./pixiv-bulk-import";

function work(id: number): PixivArtwork {
	const url =
		"https://i.pximg.net/img-original/img/2026/01/01/00/00/00/" +
		id +
		"_p0.png";
	return {
		id,
		author: "author",
		title: "title",
		tags: ["sky"],
		userId: "23",
		thumbnail: null,
		createdAt: "2026-01-01T00:00:00Z",
		pageCount: 2,
		isAnimation: false,
		pages: [
			{ preview: url, original: url, width: 1, height: 1 },
			{ preview: url, original: null, width: 1, height: 1 },
		],
	};
}
function setup() {
	const controller = new AbortController();
	const search = vi.fn(async (page: number): Promise<PixivSearchResult> => ({
		provider: "pixiv",
		posts: page === 1 ? [] : [work(1), work(2)],
		hasNextPage: page === 1,
		word: "sky",
		mappings: [],
	}));
	const artwork = vi.fn(async (id: number) => work(id));
	const options = {
		signal: controller.signal,
		addBatch: vi.fn(async (items: DownloadItem[]) => items.length),
		onProgress: vi.fn(),
	};
	return { controller, search, artwork, options };
}
it("continues past an empty page, then retries only the failed work", async () => {
	const { search, artwork, options } = setup();
	artwork
		.mockResolvedValueOnce(work(1))
		.mockRejectedValueOnce(new Error("offline"));
	const batch = createPixivBatch({ search, artwork });
	await expect(batch(options)).rejects.toThrow("offline");
	expect(await batch(options)).toEqual({
		added: 2,
		skipped: 2,
		limited: false,
	});
	expect(search.mock.calls.map(([page]) => page)).toEqual([1, 2]);
	expect(artwork.mock.calls.map(([id]) => id)).toEqual([1, 2, 2]);
	expect(options.addBatch.mock.calls[0][0][0].projects).toBeUndefined();
});
it("skips deleted works, preserves partial selections and never searches for a selection", async () => {
	const { search, artwork, options } = setup();
	artwork.mockRejectedValueOnce(
		Object.assign(new Error("gone"), { code: "NOT_FOUND" }),
	);
	const batch = createPixivBatch({
		selected: [work(1), work(2)],
		search,
		artwork,
	});
	expect(await batch({ ...options, project: "Sky" })).toEqual({
		added: 1,
		skipped: 3,
		limited: false,
	});
	expect(search).not.toHaveBeenCalled();
	expect(options.addBatch.mock.calls[0][0][0]).toMatchObject({
		projects: [{ name: "Sky" }],
		tags: [{ name: "sky", source: "pixiv" }],
	});
});
it("does not enqueue a late detail response after stopping", async () => {
	const { search, artwork, controller, options } = setup();
	artwork.mockImplementationOnce(async (id) => {
		controller.abort();
		return work(id);
	});
	const batch = createPixivBatch({ selected: [work(1)], search, artwork });
	await expect(batch(options)).rejects.toMatchObject({ name: "AbortError" });
	expect(options.addBatch).not.toHaveBeenCalled();
});
