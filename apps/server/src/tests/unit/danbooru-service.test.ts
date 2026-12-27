import { describe, expect, it, vi } from "vitest";
import {
	createDanbooruService,
	DanbooruRequestError,
} from "@solid-imager/backend/services/danbooru-service";

import { serveDanbooruThumbnail } from "@solid-imager/backend/services/danbooru-thumbnail";

function requestUrl(value: Parameters<typeof fetch>[0]): URL {
	if (value instanceof URL) return value;
	return new URL(typeof value === "string" ? value : value.url);
}

const remotePost = {
	id: 123,
	file_url: "https://cdn.donmai.us/original/123.png",
	preview_file_url: "https://cdn.donmai.us/preview/123.jpg",
	large_file_url: "https://cdn.donmai.us/sample/123.jpg",
	file_ext: "png",
	image_width: 1000,
	image_height: 800,
	file_size: 512,
	rating: "g",
	score: 10,
	created_at: "2026-01-01T00:00:00+00:00",
	source: "https://example.org/art/123",
	tag_string_artist: "artist_one artist_two",
	tag_string_character: "character",
	tag_string_copyright: "series",
	tag_string_general: "landscape blue_sky",
	tag_string_meta: "highres",
};

const autocompleteTag = {
	value: "blue_hair",
	tag: {
		name: "blue_hair",
		category: 0,
		post_count: 100,
		is_deprecated: false,
	},
};

describe("Danbooru service", () => {
	it("limits list and detail responses to the post fields consumed by the viewer", async () => {
		const fetchRemote = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(Response.json([remotePost]))
			.mockResolvedValueOnce(Response.json(remotePost));
		const service = createDanbooruService({
			fetch: fetchRemote,
			wait: async () => undefined,
		});

		await service.search({ tags: "", page: 1, limit: 40 });
		await service.getPost(remotePost.id);
		for (const [input] of fetchRemote.mock.calls) {
			expect(
				requestUrl(input).searchParams.get("only")?.split(",").sort(),
			).toEqual(Object.keys(remotePost).sort());
		}
	});

	it("encodes tag expressions, preserves categories, and applies pagination", async () => {
		const fetchRemote = vi
			.fn<typeof fetch>()
			.mockResolvedValue(Response.json([remotePost]));
		const service = createDanbooruService({
			fetch: fetchRemote,
			wait: async () => undefined,
		});
		const result = await service.search({
			tags: "landscape -monochrome order:score",
			page: 2,
			limit: 1,
		});
		const url = requestUrl(fetchRemote.mock.calls[0][0]);
		expect(url.origin).toBe("https://danbooru.donmai.us");
		expect(url.pathname).toBe("/posts.json");
		expect(url.searchParams.get("tags")).toBe(
			"landscape -monochrome order:score",
		);
		expect(url.searchParams.get("page")).toBe("2");
		expect(result.hasNextPage).toBe(true);
		expect(result.posts[0]).toMatchObject({
			id: 123,
			fileUrl: remotePost.file_url,
			tags: {
				artist: ["artist_one", "artist_two"],
				general: ["landscape", "blue_sky"],
				character: ["character"],
				copyright: ["series"],
			},
		});
	});

	it("retries malformed Wiki responses and caches a validated description", async () => {
		const page = {
			title: "blue_hair",
			body: "Blue hair.",
			other_names: [],
			updated_at: "2026-06-01T00:00:00Z",
		};
		const fetchRemote = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(Response.json([{ title: page.title }]))
			.mockResolvedValueOnce(Response.json([page]));
		const service = createDanbooruService({
			fetch: fetchRemote,
			wait: async () => undefined,
		});
		await expect(service.wikiPage(page.title)).rejects.toThrow();
		await expect(service.wikiPage(page.title)).resolves.toEqual(page);
		await expect(service.wikiPage(page.title)).resolves.toEqual(page);
		expect(fetchRemote).toHaveBeenCalledTimes(2);
	});

	it.each<{
		operation: string;
		read: (
			service: ReturnType<typeof createDanbooruService>,
		) => Promise<unknown>;
		response: unknown;
	}>([
		{
			operation: "post search",
			read: (service) =>
				service.search({ tags: "blue_hair", page: 1, limit: 40 }),
			response: [remotePost],
		},
		{
			operation: "post detail",
			read: (service) => service.getPost(remotePost.id),
			response: remotePost,
		},
		{
			operation: "wiki names",
			read: (service) => service.wikiNames("blue_hair"),
			response: [{ title: "blue_hair", other_names: ["青髪"] }],
		},
		{
			operation: "autocomplete",
			read: (service) => service.autocompleteTags("青髪"),
			response: [autocompleteTag],
		},
		{
			operation: "tag suggestions",
			read: (service) => service.suggestTags("blue"),
			response: [{ name: "blue_hair", category: 0, post_count: 100 }],
		},
	])(
		"retries malformed $operation responses and caches the valid result",
		async ({ read, response }) => {
			const fetchRemote = vi
				.fn<typeof fetch>()
				.mockResolvedValueOnce(Response.json([{}]))
				.mockResolvedValueOnce(Response.json(response));
			const service = createDanbooruService({
				fetch: fetchRemote,
				wait: async () => undefined,
			});

			await expect(read(service)).rejects.toThrow();
			const recovered = await read(service);
			await expect(read(service)).resolves.toEqual(recovered);
			expect(fetchRemote).toHaveBeenCalledTimes(2);
		},
	);

	it("returns canonical tags for aliases and skips query modifiers and deprecated tags", async () => {
		const fetchRemote = vi.fn<typeof fetch>().mockResolvedValue(
			Response.json([
				{ ...autocompleteTag, type: "tag-other-name", antecedent: "青髪" },
				{ value: "rating:general" },
				{
					value: "deprecated_tag",
					tag: {
						...autocompleteTag.tag,
						name: "deprecated_tag",
						is_deprecated: true,
					},
				},
			]),
		);
		const service = createDanbooruService({
			fetch: fetchRemote,
			wait: async () => undefined,
		});

		await expect(service.autocompleteTags("青髪")).resolves.toEqual([
			{ name: "blue_hair", category: 0, postCount: 100 },
		]);
		const url = requestUrl(fetchRemote.mock.calls[0][0]);
		expect(url.pathname).toBe("/autocomplete.json");
		expect(url.searchParams.get("search[query]")).toBe("青髪");
		expect(url.searchParams.get("search[type]")).toBe("tag");
		expect(url.searchParams.get("limit")).toBe("12");
	});

	it("coalesces concurrent tag requests and caches their results", async () => {
		const fetchRemote = vi
			.fn<typeof fetch>()
			.mockResolvedValue(
				Response.json([{ name: "blue_sky", category: 0, post_count: 100 }]),
			);
		const service = createDanbooruService({
			fetch: fetchRemote,
			wait: async () => undefined,
		});
		const [first, second] = await Promise.all([
			service.suggestTags("blue"),
			service.suggestTags("blue"),
		]);
		expect(first).toEqual([{ name: "blue_sky", category: 0, postCount: 100 }]);
		expect(second).toEqual(first);
		await service.suggestTags("blue");
		expect(fetchRemote).toHaveBeenCalledTimes(1);
		const url = requestUrl(fetchRemote.mock.calls[0][0]);
		expect(url.searchParams.get("search[name_or_alias_matches]")).toBe("blue*");
		expect(url.searchParams.get("search[order]")).toBe("count");
		expect(url.searchParams.get("only")).toBe("name,category,post_count");
	});

	it("keeps the search results when one post has a malformed file URL", async () => {
		const service = createDanbooruService({
			fetch: vi.fn<typeof fetch>().mockResolvedValue(
				Response.json([
					{ ...remotePost, file_url: "not a url" },
					{ ...remotePost, id: 124 },
				]),
			),
		});
		const result = await service.search({ tags: "", page: 1, limit: 40 });
		expect(result.posts).toMatchObject([
			{ id: 123, fileUrl: null, previewUrl: remotePost.preview_file_url },
			{ id: 124, fileUrl: remotePost.file_url },
		]);
	});

	it("does not retain upstream results marked no-store", async () => {
		const fetchRemote = vi.fn<typeof fetch>().mockImplementation(async () =>
			Response.json([remotePost], {
				headers: { "Cache-Control": "private, no-store" },
			}),
		);
		const service = createDanbooruService({
			fetch: fetchRemote,
			wait: async () => undefined,
		});
		const input = { tags: "", page: 1, limit: 40 };
		await service.search(input);
		await service.search(input);
		expect(fetchRemote).toHaveBeenCalledTimes(2);
	});

	it("keeps inaccessible media unavailable and rejects foreign media hosts", async () => {
		const fetchRemote = vi.fn<typeof fetch>().mockResolvedValue(
			Response.json({
				...remotePost,
				file_url: null,
				large_file_url: "https://attacker.test/image.jpg",
				preview_file_url: "http://127.0.0.1/secret",
			}),
		);
		const service = createDanbooruService({
			fetch: fetchRemote,
			wait: async () => undefined,
		});
		expect(await service.getPost(123)).toMatchObject({
			id: 123,
			fileUrl: null,
			sampleUrl: null,
			previewUrl: null,
		});
	});

	it("allows retry after a rate limit and does not cache errors", async () => {
		const fetchRemote = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(new Response("slow down", { status: 429 }))
			.mockResolvedValueOnce(Response.json([]));
		const service = createDanbooruService({
			fetch: fetchRemote,
			wait: async () => undefined,
		});
		await expect(
			service.search({ tags: "", page: 1, limit: 40 }),
		).rejects.toMatchObject({ status: 429 });
		expect(await service.search({ tags: "", page: 1, limit: 40 })).toEqual({
			posts: [],
			hasNextPage: false,
		});
	});

	it("keeps optional credentials in the Authorization header", async () => {
		const fetchRemote = vi
			.fn<typeof fetch>()
			.mockResolvedValue(Response.json([remotePost]));
		const service = createDanbooruService({
			fetch: fetchRemote,
			wait: async () => undefined,
			login: "test-user",
			apiKey: "test-key",
		});
		await service.search({ tags: "", page: 1, limit: 40 });
		const [url, options] = fetchRemote.mock.calls[0];
		expect(requestUrl(url).href).not.toContain("test-key");
		expect(new Headers(options?.headers).get("Authorization")).toBe(
			`Basic ${Buffer.from("test-user:test-key").toString("base64")}`,
		);
	});

	it("turns connection failures into a recoverable upstream error", async () => {
		const fetchRemote = vi
			.fn<typeof fetch>()
			.mockRejectedValue(new Error("fetch failed"));
		const service = createDanbooruService({
			fetch: fetchRemote,
			wait: async () => undefined,
		});
		await expect(service.getPost(123)).rejects.toBeInstanceOf(
			DanbooruRequestError,
		);
	});
});

it("relays only Danbooru thumbnails and identifies the viewer to the CDN", async () => {
	const url = "https://cdn.donmai.us/180x180/ab/cd/abcd.jpg";
	const fetchImage = vi
		.fn<typeof fetch>()
		.mockResolvedValue(
			new Response("thumbnail", { headers: { "content-type": "image/jpeg" } }),
		);
	const relay = (value: string) =>
		serveDanbooruThumbnail(value, undefined, fetchImage);
	for (const invalid of [
		"not a url",
		url.replace("cdn.donmai.us", "example.org"),
		url.replace("180x180", "original"),
	]) {
		expect((await relay(invalid)).status).toBe(400);
	}
	expect(fetchImage).not.toHaveBeenCalled();
	const response = await relay(url);
	expect(await response.text()).toBe("thumbnail");
	expect(response.headers.get("content-type")).toBe("image/jpeg");
	const [src, options] = fetchImage.mock.calls[0];
	expect(src).toBe(url);
	expect(options?.redirect).toBe("error");
	expect(new Headers(options?.headers).get("user-agent")).toContain(
		"SolidImager",
	);
});
