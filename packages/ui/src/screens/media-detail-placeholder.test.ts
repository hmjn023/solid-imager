import type {
	Media,
	MediaSearchResponse,
	RelatedMediaResponse,
} from "@solid-imager/core/media";
import { type InfiniteData, QueryClient } from "@tanstack/solid-query";
import { describe, expect, it, vi } from "vitest";
import { searchQueryKeys, sourceMediaQueryKeys } from "../query-options";
import {
	createPlaceholderResolver,
	findCachedMediaPlaceholder,
} from "./media-detail-placeholder";

function createMediaItem(overrides: Partial<Media> = {}): Media {
	const now = new Date("2026-01-01T00:00:00.000Z");
	return {
		id: "media-1",
		mediaSourceId: "source-1",
		filePath: "/media/one.png",
		fileName: "one.png",
		mediaType: "image",
		width: 100,
		height: 100,
		fileSize: 1000,
		description: "default",
		createdAt: now,
		modifiedAt: now,
		indexedAt: now,
		status: "active",
		...overrides,
	};
}

function createInfiniteResponse(
	media: Media[],
): InfiniteData<MediaSearchResponse> {
	return {
		pages: [
			{
				media,
				total: media.length,
				nextCursor: null,
			},
		],
		pageParams: [undefined],
	};
}

describe("findCachedMediaPlaceholder", () => {
	it("prefers the newest dataUpdatedAt within the same cache tier", () => {
		const client = new QueryClient();
		client.setQueryData(
			[...sourceMediaQueryKeys.forSource("source-1"), "old"],
			createInfiniteResponse([createMediaItem({ fileName: "old.png" })]),
			{ updatedAt: 100 },
		);
		client.setQueryData(
			[...sourceMediaQueryKeys.forSource("source-1"), "new"],
			createInfiniteResponse([createMediaItem({ fileName: "new.png" })]),
			{ updatedAt: 500 },
		);
		client.setQueryData(
			[...sourceMediaQueryKeys.forSource("source-1"), "middle"],
			createInfiniteResponse([createMediaItem({ fileName: "middle.png" })]),
			{ updatedAt: 300 },
		);

		expect(
			findCachedMediaPlaceholder(client, "source-1", "media-1")?.fileName,
		).toBe("new.png");
	});

	it("prioritizes target source cache over search and related media caches", () => {
		const client = new QueryClient();
		const related: RelatedMediaResponse = {
			items: [
				{
					media: createMediaItem({ fileName: "from-related.png" }),
					reasons: ["character"],
				},
			],
			recommendations: [],
			similarityStatus: "available",
		};
		client.setQueryData(["relatedMedia", "source-1", "other"], related, {
			updatedAt: 900,
		});
		client.setQueryData(
			[...searchQueryKeys.all(), "q"],
			createInfiniteResponse([
				createMediaItem({ fileName: "from-search.png" }),
			]),
			{ updatedAt: 800 },
		);
		client.setQueryData(
			[...sourceMediaQueryKeys.forSource("source-1"), "list"],
			createInfiniteResponse([
				createMediaItem({ fileName: "from-source.png" }),
			]),
			{ updatedAt: 100 },
		);

		expect(
			findCachedMediaPlaceholder(client, "source-1", "media-1")?.fileName,
		).toBe("from-source.png");
	});

	it("falls back to search cache and then related media cache picking newest in each tier", () => {
		const client = new QueryClient();
		client.setQueryData(
			[...searchQueryKeys.all(), "old-search"],
			createInfiniteResponse([createMediaItem({ fileName: "old-search.png" })]),
			{ updatedAt: 100 },
		);
		client.setQueryData(
			[...searchQueryKeys.all(), "new-search"],
			createInfiniteResponse([createMediaItem({ fileName: "new-search.png" })]),
			{ updatedAt: 400 },
		);
		expect(
			findCachedMediaPlaceholder(client, "source-1", "media-1")?.fileName,
		).toBe("new-search.png");

		const relatedOnly = new QueryClient();
		relatedOnly.setQueryData(
			["relatedMedia", "source-1", "a"],
			{
				items: [
					{
						media: createMediaItem({ fileName: "old-related.png" }),
						reasons: ["ip"],
					},
				],
				recommendations: [],
				similarityStatus: "available",
			} satisfies RelatedMediaResponse,
			{ updatedAt: 100 },
		);
		relatedOnly.setQueryData(
			["relatedMedia", "source-1", "b"],
			{
				items: [],
				recommendations: [
					{
						media: createMediaItem({ fileName: "new-related.png" }),
						reasons: ["tag"],
					},
				],
				similarityStatus: "available",
			} satisfies RelatedMediaResponse,
			{ updatedAt: 250 },
		);
		expect(
			findCachedMediaPlaceholder(relatedOnly, "source-1", "media-1")?.fileName,
		).toBe("new-related.png");
	});
});

describe("createPlaceholderResolver", () => {
	it("memoizes hits and misses per (mediaSourceId, mediaId)", () => {
		const client = new QueryClient();
		client.setQueryData(
			[...sourceMediaQueryKeys.forSource("source-1"), "list"],
			createInfiniteResponse([createMediaItem({ fileName: "cached.png" })]),
			{ updatedAt: 100 },
		);
		const findAllSpy = vi.spyOn(client.getQueryCache(), "findAll");
		const resolve = createPlaceholderResolver(client);

		const firstHit = resolve("source-1", "media-1");
		const secondHit = resolve("source-1", "media-1");
		expect(firstHit?.fileName).toBe("cached.png");
		expect(secondHit).toBe(firstHit);
		const callsAfterHit = findAllSpy.mock.calls.length;
		expect(callsAfterHit).toBe(1);

		const firstMiss = resolve("source-1", "missing-id");
		const secondMiss = resolve("source-1", "missing-id");
		expect(firstMiss).toBeUndefined();
		expect(secondMiss).toBeUndefined();
		const callsAfterMiss = findAllSpy.mock.calls.length;
		expect(callsAfterMiss).toBeGreaterThan(callsAfterHit);

		// Switching back to the previous ID recomputes cleanly.
		const recomputed = resolve("source-1", "media-1");
		expect(recomputed?.fileName).toBe("cached.png");
		expect(findAllSpy.mock.calls.length).toBeGreaterThan(callsAfterMiss);
	});
});
