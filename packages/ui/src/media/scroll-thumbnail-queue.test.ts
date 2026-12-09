import { describe, expect, it, vi } from "vitest";
import {
	createScrollThumbnailQueue,
	isFastThumbnailScroll,
} from "./scroll-thumbnail-queue";

describe("scroll thumbnail queue", () => {
	it("starts visible thumbnails on the first slow frame and leaves overscan waiting", () => {
		const queue = createScrollThumbnailQueue();
		const visible = vi.fn();
		const outside = vi.fn();
		queue.register(1, 0, false, visible);
		queue.register(2, 0, false, outside);

		queue.update({ startIndex: 0, endIndex: 1 }, "slow", "forward");

		expect(visible).toHaveBeenCalledExactlyOnceWith(true);
		expect(outside).not.toHaveBeenCalled();
	});

	it("waits for a second fast frame, limits starts, and drops a row left behind", () => {
		const queue = createScrollThumbnailQueue();
		const previous = vi.fn();
		const first = vi.fn();
		const second = vi.fn();
		const third = vi.fn();
		queue.register(1, 0, true, previous);
		queue.register(2, 0, false, first);
		const secondGate = queue.register(2, 1, false, second);
		queue.register(2, 2, false, third);
		const next = { startIndex: 2, endIndex: 2 };

		expect(queue.update(next, "fast", "forward")).toBe(true);
		expect(previous).toHaveBeenCalledExactlyOnceWith(false);
		expect(first).not.toHaveBeenCalled();
		queue.update(next, "fast", "forward");
		expect(first).toHaveBeenCalledExactlyOnceWith(true);
		expect(second).toHaveBeenCalledExactlyOnceWith(true);
		expect(third).not.toHaveBeenCalled();

		secondGate.settle();
		queue.update(next, "fast", "forward");
		expect(third).toHaveBeenCalledExactlyOnceWith(true);

		const beyond = vi.fn();
		queue.register(6, 0, false, beyond);
		queue.update({ startIndex: 6, endIndex: 6 }, "idle", "forward");
		expect(second).toHaveBeenCalledOnce();
		expect(beyond).toHaveBeenCalledExactlyOnceWith(true);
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
