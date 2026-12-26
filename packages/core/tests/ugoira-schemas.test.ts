import "../src/ark.config";
import { type } from "arktype";
import { describe, expect, it } from "vitest";
import { downloadItemSchema, ugoiraMetadataSchema } from "../src/public/media";

describe("ugoira download metadata", () => {
	it("keeps frame order and variable delays across the download contract", () => {
		const ugoira = {
			frames: [
				{ file: "000001.png", delay: 120 },
				{ file: "000000.png", delay: 35 },
			],
		};
		expect(
			downloadItemSchema.assert({
				targetUrl: "https://i.pximg.net/img-zip-ugoira/123.zip",
				ugoira,
			}).ugoira,
		).toEqual(ugoira);
	});
	it.each([
		"../000000.jpg",
		"/000000.jpg",
		"folder/000000.jpg",
		"000000.jpg\nfile secret",
		"000000.svg",
	])("rejects unsafe or unsupported frame name %s", (file) => {
		expect(
			ugoiraMetadataSchema({ frames: [{ file, delay: 50 }] }) instanceof
				type.errors,
		).toBe(true);
	});
	it.each([0, -1, 0.5, 60_001, Infinity])(
		"rejects invalid frame delay %s",
		(delay) => {
			expect(
				ugoiraMetadataSchema({
					frames: [{ file: "000000.jpg", delay }],
				}) instanceof type.errors,
			).toBe(true);
		},
	);
	it("rejects missing or duplicate frames", () => {
		expect(ugoiraMetadataSchema({ frames: [] }) instanceof type.errors).toBe(
			true,
		);
		expect(
			ugoiraMetadataSchema({
				frames: [
					{ file: "0.jpg", delay: 10 },
					{ file: "0.jpg", delay: 20 },
				],
			}) instanceof type.errors,
		).toBe(true);
	});
	it("bounds frame count and total duration", () => {
		expect(
			ugoiraMetadataSchema({
				frames: Array.from({ length: 10_001 }, (_, i) => ({
					file: `${i}.jpg`,
					delay: 1,
				})),
			}) instanceof type.errors,
		).toBe(true);
		expect(
			ugoiraMetadataSchema({
				frames: Array.from({ length: 61 }, (_, i) => ({
					file: `${i}.jpg`,
					delay: 60_000,
				})),
			}) instanceof type.errors,
		).toBe(true);
	});
});
