import type { DanbooruPost } from "@solid-imager/core/danbooru";
import type { DownloadItem } from "@solid-imager/core/media";
import { expect, it, vi } from "vitest";
import { createDanbooruBatch, type DanbooruBatchSearch } from "./bulk-import";

function post(id: number): DanbooruPost {
	return {
		id,
		fileUrl: `https://cdn.donmai.us/original/${id}.png`,
		previewUrl: null,
		sampleUrl: null,
		fileExt: "png",
		width: 1,
		height: 1,
		fileSize: 1,
		score: 1,
		rating: "g",
		createdAt: "2026-01-01T00:00:00Z",
		source: "",
		tags: {
			artist: [],
			character: [],
			general: ["sky"],
			copyright: [],
			meta: [],
		},
	};
}
function operations() {
	return {
		signal: new AbortController().signal,
		search: vi.fn<DanbooruBatchSearch>(),
		addBatch: vi.fn(async (items: DownloadItem[]) => items.length),
		onProgress: vi.fn(),
	};
}
it("queues only eligible selections once, without querying or assigning a project", async () => {
	const options = operations();
	const enqueue = createDanbooruBatch({
		posts: [
			post(3),
			post(3),
			{ ...post(4), fileUrl: post(3).fileUrl },
			{ ...post(5), fileUrl: null },
			{ ...post(6), fileExt: "zip" },
		],
	});
	expect(await enqueue(options)).toEqual({
		added: 1,
		skipped: 4,
		limited: false,
	});
	expect(options.search).not.toHaveBeenCalled();
	const [items] = options.addBatch.mock.calls[0];
	expect(items).toHaveLength(1);
	expect(items[0].projects).toBeUndefined();
});
it("retries the failed page with the original tags and project and preserves counts", async () => {
	const options = operations();
	options.search.mockImplementation(async ({ page }) =>
		page === 1
			? { posts: [post(1), post(2)], hasNextPage: true }
			: { posts: [post(2), post(3)], hasNextPage: false },
	);
	options.addBatch
		.mockResolvedValueOnce(1)
		.mockRejectedValueOnce(new Error("offline"));
	const enqueue = createDanbooruBatch({ tags: "sky -water" });
	const run = () => enqueue({ ...options, project: "Collection" });
	await expect(run()).rejects.toThrow("offline");
	expect(await run()).toEqual({ added: 2, skipped: 2, limited: false });
	expect(options.search.mock.calls.map(([query]) => query)).toEqual(
		[1, 2, 2].map((page) => ({ tags: "sky -water", limit: 100, page })),
	);
	expect(options.addBatch.mock.calls[2][0]).toEqual([
		expect.objectContaining({
			targetUrl: post(3).fileUrl,
			projects: [{ name: "Collection" }],
			tags: [expect.objectContaining({ name: "sky" })],
		}),
	]);
});
it("stops before requesting the next page and keeps the acknowledged progress", async () => {
	const options = operations();
	const controller = new AbortController();
	options.search.mockResolvedValue({ posts: [post(1)], hasNextPage: true });
	options.onProgress.mockImplementation(() => controller.abort());
	await expect(
		createDanbooruBatch({ tags: "" })({
			...options,
			signal: controller.signal,
		}),
	).rejects.toMatchObject({ name: "AbortError" });
	expect(options.search).toHaveBeenCalledOnce();
	expect(options.onProgress).toHaveBeenCalledExactlyOnceWith({
		added: 1,
		skipped: 0,
	});
});
it("reports a full final search page without exceeding the API page limit", async () => {
	const options = operations();
	const posts = Array.from({ length: 100 }, (_, index) => post(index + 1));
	options.search.mockImplementation(async ({ page }) => ({
		posts,
		hasNextPage: page < 1000,
	}));
	expect(await createDanbooruBatch({ tags: "sky" })(options)).toEqual({
		added: 100,
		skipped: 99900,
		limited: true,
	});
	expect(options.search).toHaveBeenCalledTimes(1000);
	expect(options.addBatch).toHaveBeenCalledOnce();
});
