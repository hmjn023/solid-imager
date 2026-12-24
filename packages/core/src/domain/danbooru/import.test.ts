import "../../ark.config";
import { type } from "arktype";
import { describe, expect, it } from "vitest";
import { downloadItemSchema } from "../media/schemas";
import { danbooruPostToDownloadItem } from "./import";
import { getDanbooruPreview } from "./media";
import { danbooruMediaUrlSchema, danbooruPostSchema } from "./schemas";

const post = danbooruPostSchema.assert({
	id: 123,
	previewUrl: null,
	sampleUrl: null,
	fileUrl: "https://cdn.donmai.us/original/123.png",
	fileExt: "png",
	width: 1000,
	height: 800,
	fileSize: 512,
	rating: "g",
	score: 10,
	createdAt: "2026-01-01T00:00:00Z",
	source: "https://example.org/art/123",
	tags: {
		artist: ["artist_one", "artist_two"],
		character: ["character"],
		copyright: ["series"],
		general: ["blue_sky"],
		meta: ["highres"],
	},
});

describe("Danbooru import metadata", () => {
	it("displays the still-image sample and keeps the original for zoom and import", () => {
		const sampleUrl = "https://cdn.donmai.us/sample/123.jpg";
		const still = { ...post, sampleUrl };
		expect(getDanbooruPreview(still)).toEqual({
			type: "image",
			url: sampleUrl,
			originalUrl: post.fileUrl,
		});
		expect(danbooruPostToDownloadItem(still)?.targetUrl).toBe(post.fileUrl);
		expect(getDanbooruPreview({ ...still, fileUrl: null })).toEqual({
			type: "image",
			url: sampleUrl,
		});
		expect(getDanbooruPreview({ ...post, sampleUrl: post.fileUrl })).toEqual({
			type: "image",
			url: post.fileUrl,
		});
	});
	it.each(["gif", "webp", "avif", "mp4", "webm", "png"])(
		"preserves playback of animated %s originals with still samples",
		(fileExt) => {
			const fileUrl = `https://cdn.donmai.us/original/123.${fileExt}`;
			expect(
				getDanbooruPreview({
					...post,
					fileUrl,
					fileExt,
					sampleUrl: "https://cdn.donmai.us/sample/123.jpg",
					tags: {
						...post.tags,
						meta: fileExt === "png" ? ["animated_png"] : [],
					},
				}),
			).toEqual({
				type: ["mp4", "webm"].includes(fileExt) ? "video" : "image",
				url: fileUrl,
			});
		},
	);
	it("previews animation video samples without treating the original ZIP as an image", () => {
		const video = "https://cdn.donmai.us/sample/123.webm";
		expect(
			getDanbooruPreview({ ...post, fileExt: "zip", sampleUrl: video }),
		).toEqual({ url: video, type: "video" });
		expect(
			getDanbooruPreview({ ...post, fileExt: "swf", sampleUrl: null }),
		).toBeNull();
		expect(getDanbooruPreview(post)).toEqual({
			url: post.fileUrl,
			type: "image",
		});
	});
	it("uses the original, preserves categorized metadata, and passes the import contract", () => {
		const item = downloadItemSchema.assert(danbooruPostToDownloadItem(post));
		expect(item.targetUrl).toBe(post.fileUrl);
		expect(item.sourceUrls).toEqual([
			post.fileUrl,
			post.source,
			"https://danbooru.donmai.us/posts/123",
		]);
		expect(item.authors).toHaveLength(2);
		expect(item.characters?.[0].name).toBe("character");
		expect(item.ips?.[0].name).toBe("series");
		expect(item.tags?.map((tag) => tag.name)).toEqual(["blue_sky", "highres"]);
	});
	it.each(["mp4", "webm"])(
		"imports the original %s video with its categorized metadata",
		(fileExt) => {
			const fileUrl = `https://cdn.donmai.us/original/123.${fileExt}`;
			const previewUrl = "https://cdn.donmai.us/180x180/123.jpg";
			const item = downloadItemSchema.assert(
				danbooruPostToDownloadItem({
					...post,
					fileExt,
					fileUrl,
					previewUrl,
					sampleUrl: "https://cdn.donmai.us/sample/123.webm",
				}),
			);
			expect(item).toEqual({
				...danbooruPostToDownloadItem(post),
				targetUrl: fileUrl,
				previewUrl,
				sourceUrls: [
					fileUrl,
					post.source,
					"https://danbooru.donmai.us/posts/123",
				],
			});
		},
	);
	it("does not enqueue samples when the original is unavailable", () => {
		expect(
			danbooruPostToDownloadItem({
				...post,
				fileUrl: null,
				sampleUrl: "https://cdn.donmai.us/sample/123.jpg",
			}),
		).toBeNull();
		expect(danbooruPostToDownloadItem({ ...post, fileExt: "zip" })).toBeNull();
	});
	it.each(["mp4", "webm", "zip", "swf"])(
		"does not substitute a video sample for an unavailable or unsupported %s original",
		(fileExt) => {
			expect(
				danbooruPostToDownloadItem({
					...post,
					fileExt,
					fileUrl: ["mp4", "webm"].includes(fileExt) ? null : post.fileUrl,
					sampleUrl: "https://cdn.donmai.us/sample/123.webm",
				}),
			).toBeNull();
		},
	);
	it("only accepts HTTPS Danbooru media hosts without credentials or custom ports", () => {
		for (const url of [
			"not a url",
			"http://cdn.donmai.us/123.jpg",
			"https://cdn.donmai.us.attacker.test/123.jpg",
			"https://user:password@cdn.donmai.us/123.jpg",
			"https://cdn.donmai.us:8080/123.jpg",
		])
			expect(danbooruMediaUrlSchema(url) instanceof type.errors).toBe(true);
	});
});
