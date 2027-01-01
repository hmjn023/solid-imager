import { describe, expect, it } from "vitest";
import { createMasonryLayout } from "./masonry-layout";

describe("masonry layout", () => {
	const layout = createMasonryLayout(
		[0.5, 2, 1, 2, 0],
		2,
		100,
		10,
		(ratio) => ratio,
	);

	it("packs each original aspect ratio into the shortest column and falls back for missing dimensions", () => {
		expect(
			layout.tiles.map((tile) => [tile.left, tile.top, tile.height]),
		).toEqual([
			[0, 0, 200],
			[110, 0, 50],
			[110, 60, 100],
			[110, 170, 50],
			[0, 210, 75],
		]);
		expect(layout.height).toBe(285);
	});

	it("keeps tall tiles visible across virtual rows in collection order", () => {
		expect(layout.intersecting(160, 210).map((tile) => tile.index)).toEqual([
			0, 3,
		]);
	});

	it("navigates by actual column and height", () => {
		expect(layout.navigate(0, "ArrowDown", 100)).toBe(4);
		expect(layout.navigate(0, "ArrowRight", 100)).toBe(2);
		expect(layout.navigate(3, "ArrowUp", 100)).toBe(2);
	});
});
