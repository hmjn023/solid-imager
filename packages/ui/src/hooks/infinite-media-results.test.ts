import type {
	MediaSearchResponse,
	SimilarMediaSearchResponse,
} from "@solid-imager/core/media";
import type { InfiniteData } from "@tanstack/solid-query";
import { createRoot, createSignal, flush } from "solid-js";
import { describe, expect, it, onTestFinished } from "vitest";
import { createMatchedRegionLookup } from "./infinite-media-results";

const MEDIA_A = "11111111-1111-4111-8111-111111111111";
const MEDIA_B = "22222222-2222-4222-8222-222222222222";
const MEDIA_C = "33333333-3333-4333-8333-333333333333";
const REGION_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REGION_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function similarityPage(
	scores: SimilarMediaSearchResponse["scores"],
): SimilarMediaSearchResponse {
	return { media: [], total: scores.length, scores };
}

describe("createMatchedRegionLookup", () => {
	it("extracts matchedRegionId from similarity pages and ignores ordinary or null entries", () => {
		const data: InfiniteData<MediaSearchResponse, number> = {
			pages: [
				{ media: [], total: 0 },
				similarityPage([
					{
						mediaId: MEDIA_A,
						cosineDistance: 0.1,
						matchedRegionId: REGION_A,
					},
					{
						mediaId: MEDIA_B,
						cosineDistance: 0.2,
						matchedRegionId: null,
					},
				]),
				similarityPage([
					{
						mediaId: MEDIA_C,
						cosineDistance: 0.3,
						matchedRegionId: REGION_C,
					},
					{
						mediaId: "44444444-4444-4444-8444-444444444444",
						cosineDistance: 0.4,
					},
				]),
			],
			pageParams: [0, 1, 2],
		};

		const lookup = createRoot((dispose) => {
			onTestFinished(dispose);
			return createMatchedRegionLookup(() => data);
		});

		expect(lookup(MEDIA_A)).toBe(REGION_A);
		expect(lookup(MEDIA_B)).toBeUndefined();
		expect(lookup(MEDIA_C)).toBe(REGION_C);
		expect(lookup("44444444-4444-4444-8444-444444444444")).toBeUndefined();
		expect(lookup("missing")).toBeUndefined();
	});

	it("returns undefined for undefined data and updates reactively", () => {
		const { lookup, setData } = createRoot((dispose) => {
			onTestFinished(dispose);
			const [data, setData] = createSignal<
				InfiniteData<MediaSearchResponse> | undefined
			>(undefined);
			return { lookup: createMatchedRegionLookup(data), setData };
		});

		expect(lookup(MEDIA_A)).toBeUndefined();

		setData({
			pages: [
				similarityPage([
					{
						mediaId: MEDIA_A,
						cosineDistance: 0.05,
						matchedRegionId: REGION_A,
					},
				]),
			],
			pageParams: [0],
		});
		flush();

		expect(lookup(MEDIA_A)).toBe(REGION_A);
	});
});
