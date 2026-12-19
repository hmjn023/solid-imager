import { flush } from "solid-js";
import { beforeEach, describe, expect, it } from "vitest";
import {
	activateRegionSimilaritySearch,
	activateSimilaritySearch,
	getGlobalSimilarityActivation,
	clearSimilaritySearch,
	searchState,
	setSearchState,
} from "./search-store";

class MemoryStorage implements Storage {
	private readonly values = new Map<string, string>();

	get length(): number {
		return this.values.size;
	}

	clear(): void {
		this.values.clear();
	}

	getItem(key: string): string | null {
		return this.values.get(key) ?? null;
	}

	key(index: number): string | null {
		return [...this.values.keys()][index] ?? null;
	}

	removeItem(key: string): void {
		this.values.delete(key);
	}

	setItem(key: string, value: string): void {
		this.values.set(key, value);
	}
}

describe("activateSimilaritySearch", () => {
	beforeEach(() => {
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			value: new MemoryStorage(),
		});
		setSearchState((draft) => {
			Object.assign(draft, {
				mode: "simple",
				selectedSource: "source-1",
				similarityAnchorMediaId: null,
				offset: 0,
				scrollY: 0,
			});
		});
		flush();
	});

	it("distinguishes a global similarity handoff from source composer updates", () => {
		const sourceActivation = getGlobalSimilarityActivation();
		activateSimilaritySearch("global-anchor", "embeddinggemma2");
		flush();
		expect(getGlobalSimilarityActivation()).toBe(sourceActivation + 1);
		expect(searchState.similarityAnchorMediaId).toBe("global-anchor");
		// A newly mounted source view owns the current epoch and can run its own composer search.
		const newSourceActivation = getGlobalSimilarityActivation();
		setSearchState((draft) => {
			draft.similarityAnchorMediaId = "source-anchor";
		});
		expect(getGlobalSimilarityActivation()).toBe(newSourceActivation);
	});

	it("writes the canonical state and clears the selected source", () => {
		activateSimilaritySearch("media-1");
		flush();

		expect(searchState.mode).toBe("simple");
		expect(searchState.similarityAnchorMediaId).toBe("media-1");
		expect(searchState.selectedSource).toBe("");
		expect(
			JSON.parse(
				sessionStorage.getItem("solid-imager:search-state:current-all") ?? "{}",
			),
		).toMatchObject({
			selectedSource: "",
			similarityAnchorMediaId: "media-1",
			similarityTopK: 1000,
		});
		expect(sessionStorage.getItem("current-all")).toBeNull();
	});

	it("activates region similarity search and clears region anchor on media similarity or clear", () => {
		const regionId = "01950000-0000-7000-8000-000000000022";
		const mediaId = "01950000-0000-7000-8000-000000000011";
		const prevEpoch = getGlobalSimilarityActivation();
		activateRegionSimilaritySearch(
			{ id: regionId, mediaId },
			"embeddinggemma2",
			"crop",
		);
		flush();
		expect(getGlobalSimilarityActivation()).toBe(prevEpoch + 1);
		expect(searchState.similarityAnchorMediaId).toBe(mediaId);
		expect(searchState.similarityAnchorRegionId).toBe(regionId);
		expect(searchState.similarityModel).toBe("embeddinggemma2");
		expect(searchState.similarityScope).toBe("crop");
		expect(searchState.selectedSource).toBe("");

		activateSimilaritySearch(mediaId);
		flush();
		expect(searchState.similarityAnchorMediaId).toBe(mediaId);
		expect(searchState.similarityAnchorRegionId).toBeNull();

		activateRegionSimilaritySearch({ id: regionId, mediaId });
		flush();
		clearSimilaritySearch();
		flush();
		expect(searchState.similarityAnchorMediaId).toBeNull();
		expect(searchState.similarityAnchorRegionId).toBeNull();
	});
});

describe("clearSimilaritySearch", () => {
	beforeEach(() => {
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			value: new MemoryStorage(),
		});
		setSearchState((draft) => {
			Object.assign(draft, {
				mode: "pro",
				selectedSource: "source-2",
				similarityAnchorMediaId: "media-1",
				offset: 10,
				scrollY: 100,
			});
		});
		flush();
	});

	it("clears the anchor and persists canonical state without changing source", () => {
		clearSimilaritySearch();
		flush();

		expect(searchState.mode).toBe("pro");
		expect(searchState.selectedSource).toBe("source-2");
		expect(searchState.similarityAnchorMediaId).toBeNull();
		expect(searchState.offset).toBe(0);
		expect(searchState.scrollY).toBe(0);
		expect(
			JSON.parse(
				sessionStorage.getItem("solid-imager:search-state:current-all") ?? "{}",
			),
		).toMatchObject({
			selectedSource: "source-2",
			similarityAnchorMediaId: null,
			similarityTopK: 1000,
			mode: "pro",
		});
	});

	it("overwrites malformed canonical state safely", () => {
		sessionStorage.setItem("solid-imager:search-state:current-all", "not-json");

		expect(() => clearSimilaritySearch()).not.toThrow();
		expect(
			sessionStorage.getItem("solid-imager:search-state:current-all"),
		).toContain('"mode":"pro"');
	});
});
