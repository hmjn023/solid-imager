import { defaultState } from "@solid-imager/core/search";
import { t } from "@solid-imager/i18n";
import { describe, expect, it } from "vitest";
import type { SearchPageFilterData } from "../hooks/use-search-page";
import {
	getActiveTagSuggestionQuery,
	getAdvancedConditionChips,
	getSearchComposerSuggestions,
	getSearchComposerTokens,
	parseSemanticSearchDraft,
	parseSimilarityAnchor,
	parseSimilarityTopK,
	type SearchToken,
} from "./search-composer-utils";

describe("parseSemanticSearchDraft", () => {
	it("preserves complete phrases and removes surrounding quotes", () => {
		expect(parseSemanticSearchDraft("text:赤い服の キャラクター")).toBe(
			"赤い服の キャラクター",
		);
		expect(parseSemanticSearchDraft(' TEXT: "blue hair, red dress" ')).toBe(
			"blue hair, red dress",
		);
		expect(
			parseSemanticSearchDraft(`${t("searchComposerUtils.text")}: sunset sky`),
		).toBe("sunset sky");
	});
	it("distinguishes an empty prefix from ordinary searches", () => {
		expect(parseSemanticSearchDraft("text:  ")).toBe("");
		expect(parseSemanticSearchDraft("name:text:cat")).toBeUndefined();
		expect(parseSemanticSearchDraft(`text:${"a".repeat(2100)}`)).toHaveLength(
			2000,
		);
	});
});

const filterData = {
	tags: [{ name: "blue hair" }, { name: "blush" }, { name: "green" }],
	ips: [{ name: "Idolmaster" }],
	characters: [{ name: "Hoshino Ai" }],
	authors: [{ name: "Artist", accountId: "artist_01" }],
	projects: [{ name: "Summer collection" }],
} as SearchPageFilterData;

describe("getSearchComposerSuggestions", () => {
	it("maps each relation prefix to its selected state key", () => {
		expect(getSearchComposerSuggestions("tag:blue", filterData, [])).toEqual([
			{
				key: "selectedTags",
				label: "blue hair",
				prefix: "tag",
				value: "blue hair",
			},
		]);
		expect(getSearchComposerSuggestions("-tag:", filterData, [])[0]?.key).toBe(
			"excludeTags",
		);
		expect(getSearchComposerSuggestions("ip:ido", filterData, [])[0]?.key).toBe(
			"selectedIps",
		);
		expect(
			getSearchComposerSuggestions("character:ai", filterData, [])[0]?.key,
		).toBe("selectedCharacters");
		expect(
			getSearchComposerSuggestions("author:artist", filterData, [])[0]?.label,
		).toBe("Artist：artist_01");
		expect(
			getSearchComposerSuggestions("project:summer", filterData, [])[0]?.key,
		).toBe("selectedProjects");
	});

	it("matches case-insensitively and excludes selected values", () => {
		const tokens: SearchToken[] = [
			{ key: "selectedTags", prefix: "tag", value: "blue hair" },
		];

		expect(
			getSearchComposerSuggestions("tag:BLUE", filterData, tokens),
		).toEqual([]);
		expect(
			getSearchComposerSuggestions("tag:", filterData, tokens).map(
				(suggestion) => suggestion.value,
			),
		).toEqual(["blush", "green"]);
	});

	it("does not offer suggestions for free text or comma-separated values", () => {
		expect(getSearchComposerSuggestions("image", filterData, [])).toEqual([]);
		expect(
			getSearchComposerSuggestions("tag:blue,red", filterData, []),
		).toEqual([]);
	});
});

describe("parseSimilarityAnchor", () => {
	it("accepts UUID media IDs", () => {
		expect(parseSimilarityAnchor("11111111-1111-4111-8111-111111111111")).toBe(
			"11111111-1111-4111-8111-111111111111",
		);
	});

	it("rejects non-UUID values", () => {
		expect(parseSimilarityAnchor("not-a-media-id")).toBeUndefined();
	});
});

describe("getSearchComposerTokens", () => {
	it("exposes similarity ordering as similarity and limit tokens", () => {
		const state = {
			...defaultState,
			similarityAnchorMediaId: "11111111-1111-4111-8111-111111111111",
			similarityTopK: 37,
		};

		expect(getSearchComposerTokens(state)).toEqual([
			{
				key: "similarityAnchorMediaId",
				prefix: "similar",
				value: "11111111-1111-4111-8111-111111111111",
			},
			{
				key: "similarityTopK",
				prefix: "limit",
				value: "37",
				removable: false,
			},
		]);
	});

	it("does not expose similarity options when no anchor is set", () => {
		expect(getSearchComposerTokens(defaultState)).toEqual([]);
	});

	it("exposes region similarity ordering as similar-region and limit tokens", () => {
		const state = {
			...defaultState,
			similarityAnchorMediaId: "11111111-1111-4111-8111-111111111111",
			similarityAnchorRegionId: "22222222-2222-4222-8222-222222222222",
			similarityTopK: 42,
		};

		expect(getSearchComposerTokens(state)).toEqual([
			{
				key: "similarityAnchorRegionId",
				prefix: "similar-region",
				value: "22222222-2222-4222-8222-222222222222",
			},
			{
				key: "similarityTopK",
				prefix: "limit",
				value: "42",
				removable: false,
			},
		]);
	});
});

describe("parseSimilarityTopK", () => {
	it("accepts arbitrary supported result sizes", () => {
		expect(parseSimilarityTopK("20")).toBe(20);
		expect(parseSimilarityTopK("50")).toBe(50);
		expect(parseSimilarityTopK("100")).toBe(100);
		expect(parseSimilarityTopK("37")).toBe(37);
	});

	it("rejects unsupported result sizes", () => {
		expect(parseSimilarityTopK("0")).toBeUndefined();
		expect(parseSimilarityTopK("200")).toBe(200);
		expect(parseSimilarityTopK("abc")).toBeUndefined();
	});
});

describe("getAdvancedConditionChips", () => {
	it("flattens nested criteria including negated rules", () => {
		expect(
			getAdvancedConditionChips({
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "tag",
						operator: "equals",
						value: "night_sky",
					},
					{
						type: "criterion",
						target: "rating",
						operator: "gte",
						value: 4,
					},
					{
						type: "group",
						operator: "or",
						negate: true,
						children: [
							{
								type: "criterion",
								target: "tag",
								operator: "equals",
								value: "sketch",
							},
						],
					},
				],
			}),
		).toEqual([
			{ id: "0.0:tag:night_sky", label: "tag=night_sky", destructive: false },
			{ id: "0.1:rating:4", label: "rating>=4", destructive: false },
			{ id: "0.2.0:-tag:sketch", label: "-tag=sketch", destructive: true },
		]);
	});
});

describe("getActiveTagSuggestionQuery", () => {
	it("returns trimmed query only for tag: and -tag: prefixes", () => {
		expect(getActiveTagSuggestionQuery("tag:blue")).toBe("blue");
		expect(getActiveTagSuggestionQuery("foo -tag:sketch")).toBe("sketch");
		expect(getActiveTagSuggestionQuery("ip:idol")).toBeUndefined();
		expect(getActiveTagSuggestionQuery("plain text")).toBeUndefined();
	});
});
