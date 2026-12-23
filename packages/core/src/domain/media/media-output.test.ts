import { expect, it } from "vitest";
import {
	mediaOutput,
	mediaSearchOutput,
	parseMediaSearchResponse,
} from "./media-output";
import { mediaSchema, mediaSearchResponseSchema } from "./schemas";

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
