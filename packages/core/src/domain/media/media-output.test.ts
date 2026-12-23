import { expect, it } from "vitest";
import {
	mediaOutput,
	mediaSearchOutput,
	parseMediaSearchResponse,
	relatedMediaOutput,
	similarMediaOutput,
	mediaActivityOutput,
	bulkMediaOutput,
} from "./media-output";
import {
	relatedMediaResponseSchema,
	similarMediaSearchResponseSchema,
	mediaActivitySchema,
	bulkMediaOperationResultSchema,
	mediaSchema,
	mediaSearchResponseSchema,
} from "./schemas";

const id = "0192d9ad-90b7-7bf3-b101-e923456789ab";
const row = {
	id,
	mediaSourceId: id,
	filePath: "nested/a.png",
	fileName: "a.png",
	mediaType: "image",
	width: 640,
	height: 480,
	fileSize: null,
	description: null,
	status: "active",
	createdAt: "2026-02-03T04:05:06Z",
	indexedAt: new Date(1000),
	modifiedAt: 12345,
	extra: "strip",
};
const cursor = { id, value: null, total: 5, extra: true };

it("matches the published media output, including date coercion and unknown keys", () => {
	for (const mediaType of ["image", "video", "audio"]) {
		const input = { ...row, mediaType };
		expect(mediaOutput.assert(input)).toStrictEqual(mediaSchema.parse(input));
		for (const optional of [
			{},
			{ nextCursor: undefined },
			{ nextCursor: null },
			{ nextCursor: cursor },
		]) {
			const page = { media: [input], total: 5, extra: true, ...optional };
			const expected = mediaSearchResponseSchema.parse(page);
			expect(mediaSearchOutput.assert(page)).toStrictEqual(expected);
			expect(parseMediaSearchResponse(expected)).toStrictEqual(expected);
			expect(page.extra).toBe(true);
			expect(input.extra).toBe("strip");
		}
	}
});

it("rejects malformed records and cursors on both validation paths", async () => {
	const page = { media: [row], total: 1 };
	for (const input of [
		...[
			{ id: "bad" },
			{ status: "invalid" },
			{ createdAt: "bad" },
			{ width: Infinity },
			{ fileName: undefined },
		].map((change) => ({ ...page, media: [{ ...row, ...change }] })),
		...[1.5, -1, Number.MAX_SAFE_INTEGER + 1].map((total) => ({
			...page,
			nextCursor: { ...cursor, total },
		})),
	]) {
		expect(mediaSearchResponseSchema.safeParse(input).success).toBe(false);
		expect(
			(await mediaSearchOutput["~standard"].validate(input)).issues,
		).toBeDefined();
	}
});

it("strips private paths from both related media lists and requires a reason", () => {
	const item = { media: row, reasons: ["ip", "tag"] };
	const response = {
		items: [item],
		recommendations: [item],
		similarityStatus: "available",
	};
	const actual = relatedMediaOutput.assert(response);
	expect(actual).toStrictEqual(relatedMediaResponseSchema.parse(response));
	expect(actual.items[0].media).not.toHaveProperty("filePath");
	expect(actual.recommendations[0].media).not.toHaveProperty("filePath");
	expect(() =>
		relatedMediaOutput.assert({
			...response,
			items: [{ media: row, reasons: [] }],
		}),
	).toThrow();
});

it("preserves scores, nullable dates and individual bulk outcomes", () => {
	const score = {
		mediaId: id,
		cosineDistance: 0.5,
		matchedRegionId: null,
		matchedKind: "full",
	};
	const page = { media: [row], total: 1, scores: [score] };
	expect(similarMediaOutput.assert(page)).toStrictEqual(
		similarMediaSearchResponseSchema.parse(page),
	);
	expect(() =>
		similarMediaOutput.assert({
			...page,
			scores: [{ ...score, matchedKind: "bad" }],
		}),
	).toThrow();
	for (const lastViewedAt of [null, 12345, row.createdAt]) {
		const activity = { rating: 5, favorite: false, viewCount: 1, lastViewedAt };
		expect(mediaActivityOutput.assert(activity)).toStrictEqual(
			mediaActivitySchema.parse(activity),
		);
		expect(() =>
			mediaActivityOutput.assert({ ...activity, rating: 6 }),
		).toThrow();
	}
	const result = {
		success: false,
		items: [
			{ mediaId: id, status: "succeeded", error: "remove" },
			{ mediaId: id, status: "failed", error: "reason", retryable: false },
			{ mediaId: id, status: "not_processed", error: "reason" },
		],
	};
	expect(bulkMediaOutput.assert(result)).toStrictEqual(
		bulkMediaOperationResultSchema.parse(result),
	);
	expect(() =>
		bulkMediaOutput.assert({
			success: false,
			items: [{ mediaId: id, status: "failed" }],
		}),
	).toThrow();
});
