import { describe, expect, it } from "vitest";
import {
	DEFAULT_PROVENANCE,
	EXTERNAL_PROVENANCE_RANK,
	PROVENANCE,
	dedupeByProvenance,
	getProvenanceRank,
	isManualProvenance,
	normalizeProvenance,
	shouldOverwriteProvenance,
} from "./provenance";

describe("provenance policy", () => {
	it("normalizes omitted, blank, and legacy user_provided sources to manual", () => {
		expect(normalizeProvenance(undefined)).toBe(DEFAULT_PROVENANCE);
		expect(normalizeProvenance(null)).toBe("manual");
		expect(normalizeProvenance("")).toBe("manual");
		expect(normalizeProvenance("   ")).toBe("manual");
		expect(normalizeProvenance("user_provided")).toBe("manual");
		expect(normalizeProvenance("  danbooru  ")).toBe("danbooru");
		expect(normalizeProvenance("pixiv")).toBe("pixiv");
		expect(normalizeProvenance("AI")).toBe("AI");
	});

	it("identifies manual and legacy user_provided as manual provenance", () => {
		expect(isManualProvenance("manual")).toBe(true);
		expect(isManualProvenance("user_provided")).toBe(true);
		expect(isManualProvenance("danbooru")).toBe(false);
		expect(isManualProvenance("AI")).toBe(false);
		expect(isManualProvenance("character_link")).toBe(false);
	});

	it("orders ranks as manual (and legacy user_provided) > external imports > AI > character_link", () => {
		expect(getProvenanceRank(PROVENANCE.MANUAL)).toBe(
			getProvenanceRank(PROVENANCE.LEGACY_USER_PROVIDED),
		);
		expect(getProvenanceRank(PROVENANCE.MANUAL)).toBeGreaterThan(
			getProvenanceRank(PROVENANCE.DANBOORU),
		);
		expect(getProvenanceRank(PROVENANCE.DANBOORU)).toBe(
			getProvenanceRank(PROVENANCE.DICTIONARY),
		);
		expect(getProvenanceRank(PROVENANCE.DANBOORU)).toBe(
			getProvenanceRank(PROVENANCE.PIXIV),
		);
		expect(getProvenanceRank(PROVENANCE.DANBOORU)).toBe(
			getProvenanceRank(PROVENANCE.COMFYUI_WORKFLOW),
		);
		expect(getProvenanceRank(PROVENANCE.DANBOORU)).toBe(
			getProvenanceRank(PROVENANCE.RESTORED),
		);
		expect(getProvenanceRank("custom_external")).toBe(EXTERNAL_PROVENANCE_RANK);
		expect(getProvenanceRank(PROVENANCE.DANBOORU)).toBeGreaterThan(
			getProvenanceRank(PROVENANCE.AI),
		);
		expect(getProvenanceRank(PROVENANCE.AI)).toBeGreaterThan(
			getProvenanceRank(PROVENANCE.CHARACTER_LINK),
		);
	});

	it("enforces overwrite precedence correctly", () => {
		expect(shouldOverwriteProvenance("character_link", "AI")).toBe(true);
		expect(shouldOverwriteProvenance("AI", "danbooru")).toBe(true);
		expect(shouldOverwriteProvenance("danbooru", "pixiv")).toBe(true);
		expect(shouldOverwriteProvenance("danbooru", "manual")).toBe(true);
		expect(shouldOverwriteProvenance("user_provided", "manual")).toBe(true);
		expect(shouldOverwriteProvenance("manual", "user_provided")).toBe(true);
		expect(shouldOverwriteProvenance("manual", "danbooru")).toBe(false);
		expect(shouldOverwriteProvenance("manual", "dictionary")).toBe(false);
		expect(shouldOverwriteProvenance("AI", "dictionary")).toBe(true);
		expect(shouldOverwriteProvenance("dictionary", "manual")).toBe(true);
		expect(shouldOverwriteProvenance("dictionary", "AI")).toBe(false);
		expect(shouldOverwriteProvenance("user_provided", "danbooru")).toBe(false);
		expect(shouldOverwriteProvenance("manual", "custom_external")).toBe(false);
		expect(shouldOverwriteProvenance("danbooru", "AI")).toBe(false);
		expect(shouldOverwriteProvenance("AI", "character_link")).toBe(false);
		expect(shouldOverwriteProvenance("manual", "AI")).toBe(false);
	});

	it("deduplicates batch items keeping the highest provenance rank and later item on ties", () => {
		const items = [
			{ id: "a", source: "AI", confidence: 0.4 },
			{ id: "a", source: "manual", confidence: 1 },
			{ id: "a", source: "danbooru", confidence: 0.8 },
			{ id: "b", source: "danbooru", confidence: 0.5 },
			{ id: "b", source: "pixiv", confidence: 0.9 },
		];
		expect(
			dedupeByProvenance(
				items,
				(item) => item.id,
				(item) => item.source,
			),
		).toEqual([
			{ id: "a", source: "manual", confidence: 1 },
			{ id: "b", source: "pixiv", confidence: 0.9 },
		]);
	});
});
