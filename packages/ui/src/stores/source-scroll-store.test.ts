import { afterEach, beforeEach, expect, it, vi } from "vitest";

const storageKey = "solid-imager-scroll-positions";
beforeEach(() => {
	vi.resetModules();
});
afterEach(() => {
	vi.unstubAllGlobals();
});

it("works when accessing sessionStorage itself is blocked", async () => {
	vi.stubGlobal("sessionStorage", undefined);
	Object.defineProperty(globalThis, "sessionStorage", {
		configurable: true,
		get() {
			throw new DOMException("blocked", "SecurityError");
		},
	});
	const { flush } = await import("solid-js");
	const store = await import("./source-scroll-store");
	store.setScrollPosition("source", 42);
	flush();
	expect(store.getScrollPosition("source")).toBe(42);
});

it("keeps in-memory updates after read and quota failures", async () => {
	const setItem = vi.fn(() => {
		throw new DOMException("full", "QuotaExceededError");
	});
	vi.stubGlobal("sessionStorage", {
		getItem() {
			throw new DOMException("blocked", "SecurityError");
		},
		setItem,
	});
	const { flush } = await import("solid-js");
	const store = await import("./source-scroll-store");
	store.setScrollPosition("source", 55, "entry");
	flush();
	expect(setItem).toHaveBeenCalledOnce();
	expect(store.getScrollPosition("source", "entry")).toBe(55);
});

it("trims oversized persisted history on load and keeps the 150 most recently written entries across sources", async () => {
	const positions: Record<string, number> = { source: 45 };
	for (let i = 1; i <= 152; i++) positions["source::history:" + i] = i;
	let saved = JSON.stringify({ scrollPositions: positions });
	vi.stubGlobal("sessionStorage", {
		getItem: (key: string) => (key === storageKey ? saved : null),
		setItem: (key: string, value: string) => {
			if (key === storageKey) saved = value;
		},
	});
	const { flush } = await import("solid-js");
	const store = await import("./source-scroll-store");
	const check = () => {
		expect(Object.keys(store.sourcesState.scrollPositions)).toHaveLength(151);
		expect(JSON.parse(saved)).toEqual({
			scrollPositions: store.sourcesState.scrollPositions,
		});
		expect(store.getScrollPosition("source")).toBe(45);
	};
	check();
	expect(store.getScrollPosition("source", "2")).toBe(0);
	expect(store.getScrollPosition("source", "3")).toBe(3);
	store.setScrollPosition("source", 77, "3");
	flush();
	store.setScrollPosition("other", 88, "new");
	flush();
	check();
	expect(store.getScrollPosition("source", "3")).toBe(77);
	expect(store.getScrollPosition("source", "4")).toBe(0);
	expect(store.getScrollPosition("other", "new")).toBe(88);
});
