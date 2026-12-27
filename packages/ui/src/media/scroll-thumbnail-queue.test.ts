import { describe, expect, it, vi } from "vitest";
import {
	createScrollThumbnailQueue,
	isFastThumbnailScroll,
} from "./scroll-thumbnail-queue";

describe("scroll thumbnail queue", () => {
	it("starts visible thumbnails on the first slow frame and prefetches the next row", () => {
		const queue = createScrollThumbnailQueue();
		const visible = vi.fn();
		const outside = vi.fn();
		queue.register(1, 0, false, visible);
		queue.register(2, 0, false, outside);

		queue.update({ startIndex: 0, endIndex: 1 }, "slow", "forward");

		expect(visible).toHaveBeenCalledExactlyOnceWith(true);
		expect(outside).toHaveBeenCalledExactlyOnceWith(true);
	});

	it("starts visible tiles immediately, limits fast requests and refills settled slots", () => {
		const queue = createScrollThumbnailQueue();
		const previous = vi.fn();
		queue.register(1, 0, true, previous);
		const ahead = vi.fn();
		queue.register(4, 0, false, ahead);
		const tiles = Array.from({ length: 13 }, (_, index) => {
			const start = vi.fn();
			const gate = queue.register(index < 7 ? 2 : 3, index % 7, false, start);
			return { start, gate };
		});
		const range = { startIndex: 2, endIndex: 3 };
		queue.update(range, "fast", "forward");
		expect(previous).toHaveBeenCalledExactlyOnceWith(false);
		expect(tiles.filter((tile) => tile.start.mock.calls.length)).toHaveLength(
			12,
		);
		expect(tiles[6].start).not.toHaveBeenCalled();
		tiles[7].gate.settle();
		queue.update(range, "fast", "forward");
		expect(tiles[6].start).toHaveBeenCalledExactlyOnceWith(true);
		expect(ahead).not.toHaveBeenCalled();
		queue.update(range, "idle", null);
		expect(ahead).not.toHaveBeenCalled();
	});

	it("warms two tiles ahead only when the visible row has settled", () => {
		const queue = createScrollThumbnailQueue();
		const visible = queue.register(1, 0, true, vi.fn());
		const ahead = [vi.fn(), vi.fn(), vi.fn()];
		ahead.forEach((start, column) => queue.register(2, column, false, start));
		const range = { startIndex: 1, endIndex: 1 };
		queue.update(range, "idle", null);
		expect(ahead[0]).not.toHaveBeenCalled();

		visible.settle();
		queue.update(range, "idle", null);
		expect(ahead[0]).toHaveBeenCalledExactlyOnceWith(true);
		expect(ahead[1]).toHaveBeenCalledExactlyOnceWith(true);
		expect(ahead[2]).not.toHaveBeenCalled();
	});

	it("recognizes a jump after a pause without treating short movements as fast", () => {
		expect(isFastThumbnailScroll(20, 16)).toBe(false);
		expect(isFastThumbnailScroll(100, 33)).toBe(true);
		expect(isFastThumbnailScroll(200, 1_000)).toBe(true);
	});
});

it("bounds proxy requests through brief idle frames and resumes with visible tiles", () => {
	const queue = createScrollThumbnailQueue(2);
	const tiles = Array.from({ length: 8 }, (_, column) => {
		const start = vi.fn();
		const item = queue.register(3, column, false, start);
		return { start, item };
	});
	const range = { startIndex: 3, endIndex: 3 };
	for (const motion of ["fast", "idle", "slow", "idle"] as const) {
		queue.update(range, motion, "forward");
		expect(tiles.filter((t) => t.start.mock.calls.length)).toHaveLength(2);
	}
	tiles[0].item.settle();
	queue.update(range, "idle", null);
	expect(tiles[2].start).toHaveBeenCalledExactlyOnceWith(true);
	expect(tiles[3].start).not.toHaveBeenCalled();
});
