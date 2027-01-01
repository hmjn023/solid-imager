import { describe, expect, it } from "vitest";
import {
	exceedsInputLimit,
	exceedsMergeLimit,
	mergeGeometry,
} from "./image-merge";

const portrait = { width: 100, height: 200 };
const landscape = { width: 300, height: 100 };

describe("mergeGeometry", () => {
	it("matches heights and inserts a gap only between images", () => {
		expect(mergeGeometry([portrait, landscape], "horizontal", 8, 2)).toEqual({
			width: 708,
			height: 200,
			rects: [
				{ x: 0, y: 0, width: 100, height: 200 },
				{ x: 108, y: 0, width: 600, height: 200 },
			],
		});
	});
	it("matches widths in selection order", () => {
		expect(mergeGeometry([landscape, portrait], "vertical", 5, 2)).toEqual({
			width: 300,
			height: 705,
			rects: [
				{ x: 0, y: 0, width: 300, height: 100 },
				{ x: 0, y: 105, width: 300, height: 600 },
			],
		});
	});
	it("centers each image and preserves the incomplete final row", () => {
		expect(
			mergeGeometry([portrait, landscape, portrait], "grid", 4, 2),
		).toEqual({
			width: 604,
			height: 404,
			rects: [
				{ x: 100, y: 0, width: 100, height: 200 },
				{ x: 304, y: 50, width: 300, height: 100 },
				{ x: 100, y: 204, width: 100, height: 200 },
			],
		});
	});
	it("clamps column count after removal", () => {
		expect(mergeGeometry([portrait, portrait], "grid", 0, 4).width).toBe(200);
	});
});

it("guards the input budget and checks output dimensions after layout", () => {
	const square = { width: 4000, height: 4000 };
	expect(exceedsInputLimit([square, square])).toBe(false);
	expect(exceedsInputLimit([square, square, portrait])).toBe(true);
	expect(
		exceedsMergeLimit(mergeGeometry([square, square], "horizontal", 1, 2)),
	).toBe(true);
	expect(exceedsMergeLimit({ width: 16385, height: 1 })).toBe(true);
});
