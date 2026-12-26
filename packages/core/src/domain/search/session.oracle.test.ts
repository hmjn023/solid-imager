import "../../ark.config";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { type } from "arktype";
import * as fc from "fast-check";
import {
	similarMediaRequestSchema,
	similarMediaScoreSchema,
} from "../tagging/schemas";
import type { SearchCriterion, SearchGroup } from "./criteria";
import type { SimilarityModel, SimilarityScope } from "./embedding";
import {
	safeSearchSnapshotStateSchema,
	searchSnapshotStateSchema,
} from "./history";
import {
	DEFAULT_SIMILARITY_TOP_K,
	defaultState,
	type SearchState,
} from "./schema";
import { decodeSearchSession, encodeSearchSession } from "./session";
import type { MediaSort } from "./sort";

const uuidArb = fc.oneof(fc.uuid({ version: 4 }), fc.uuid({ version: 7 }));
const similarityModelArb = fc.constantFrom<SimilarityModel>(
	"ccip",
	"embeddinggemma2",
);
const similarityScopeArb = fc.constantFrom<SimilarityScope>(
	"all",
	"media",
	"crop",
);
const sortByArb = fc.constantFrom<MediaSort>(
	"date",
	"modifiedAt",
	"indexedAt",
	"name",
	"size",
	"resolution",
	"rating",
	"viewCount",
);
const sortOrderArb = fc.constantFrom<"asc" | "desc">("asc", "desc");
const tokenArb = fc.constantFrom(
	"cat",
	"dog",
	"animal",
	"blurry",
	"星 雲",
	"night sky",
	"sea",
	"portrait",
	"legacy",
);
const searchQueryArb = fc.string({ maxLength: 40 });
const sourceArb = fc.oneof(fc.string({ maxLength: 40 }), uuidArb);
const semanticQueryArb = fc.oneof(
	fc.constant(""),
	fc.string({ maxLength: 80 }),
	fc.string({ minLength: 2000, maxLength: 2000 }),
);
const validTopKArb = fc.oneof(
	fc.constant(1),
	fc.constant(DEFAULT_SIMILARITY_TOP_K),
	fc.integer({ min: 2, max: 50_000 }),
);

const numericTargetArb = fc.constantFrom(
	"rating",
	"viewCount",
	"fileSize",
	"width",
	"height",
);
const textTargetArb = fc.constantFrom(
	"keyword",
	"fileName",
	"description",
	"tag",
	"author",
	"project",
	"ip",
	"character",
	"folder",
);
const completeCriterionArb: fc.Arbitrary<SearchCriterion> = fc.oneof(
	fc.record({
		type: fc.constant("criterion" as const),
		target: numericTargetArb,
		operator: fc.constantFrom("equals", "gt", "gte", "lt", "lte"),
		value: fc.nat({ max: 10_000 }),
		negate: fc.boolean(),
	}),
	fc.record({
		type: fc.constant("criterion" as const),
		target: numericTargetArb,
		operator: fc.constantFrom("isEmpty", "isNotEmpty"),
		value: fc.constant(null),
		negate: fc.boolean(),
	}),
	fc.record({
		type: fc.constant("criterion" as const),
		target: textTargetArb,
		operator: fc.constantFrom("equals", "contains", "startsWith", "endsWith"),
		value: fc.string({ maxLength: 24 }),
		negate: fc.boolean(),
	}),
	fc.record({
		type: fc.constant("criterion" as const),
		target: textTargetArb,
		operator: fc.constantFrom("in", "notIn"),
		value: fc.array(fc.string({ maxLength: 12 }), { maxLength: 3 }),
		negate: fc.boolean(),
	}),
);

function nonEmptyGroupArb(depth: number): fc.Arbitrary<SearchGroup> {
	const child =
		depth === 0
			? completeCriterionArb
			: fc.oneof(completeCriterionArb, nonEmptyGroupArb(depth - 1));
	return fc.record({
		type: fc.constant("group" as const),
		operator: fc.constantFrom("and", "or"),
		children: fc.array(child, { minLength: 1, maxLength: 3 }),
		negate: fc.boolean(),
	});
}

function emptyGroup(): SearchGroup {
	return { type: "group", operator: "and", children: [] };
}

function outcome<T>(run: () => T) {
	try {
		return { result: run() };
	} catch (error) {
		return { error: String(error) };
	}
}

const UUID_MEDIA_A = "11111111-1111-4111-8111-111111111111";
const UUID_MEDIA_B = "22222222-2222-7222-8222-222222222222";
const UUID_REGION_A = "33333333-3333-4333-8333-333333333333";
const UUID_REGION_B = "44444444-4444-7444-8444-444444444444";
const UUID_SOURCE_A = "55555555-5555-4555-8555-555555555555";

// ---------------------------------------------------------------------------
// Law 1: Search session round-trip
// ---------------------------------------------------------------------------

type RoundTripHistory = {
	mode: "simple" | "pro";
	activePresetId: number | null;
	searchQuery: string;
	selectedTags: string[];
	excludeTags: string[];
	tagMode: "and" | "or";
	selectedSource: string;
	fallbackSource: string;
	selectedProjects: string[];
	selectedIps: string[];
	selectedCharacters: string[];
	selectedAuthors: string[];
	advancedCondition: SearchGroup | null;
	similarityAnchorMediaId: string | null;
	similarityAnchorRegionId: string | null;
	similarityTopK: number;
	similarityModel: SimilarityModel;
	similarityScope: SimilarityScope;
	semanticQuery: string;
	limit: number;
	offset: number;
	sortBy: MediaSort;
	sortOrder: "asc" | "desc";
	scrollY: number;
};

const roundTripArb: fc.Arbitrary<RoundTripHistory> = fc.record({
	mode: fc.constantFrom("simple", "pro"),
	activePresetId: fc.option(fc.integer({ min: 1, max: 1000 }), { nil: null }),
	searchQuery: searchQueryArb,
	selectedTags: fc.array(fc.string({ maxLength: 20 }), { maxLength: 3 }),
	excludeTags: fc.array(fc.string({ maxLength: 20 }), { maxLength: 3 }),
	tagMode: fc.constantFrom("and", "or"),
	selectedSource: sourceArb,
	fallbackSource: sourceArb,
	selectedProjects: fc.array(fc.string({ maxLength: 20 }), { maxLength: 2 }),
	selectedIps: fc.array(fc.string({ maxLength: 20 }), { maxLength: 2 }),
	selectedCharacters: fc.array(fc.string({ maxLength: 20 }), { maxLength: 2 }),
	selectedAuthors: fc.array(fc.string({ maxLength: 20 }), { maxLength: 2 }),
	advancedCondition: fc.option(nonEmptyGroupArb(2), { nil: null }),
	similarityAnchorMediaId: fc.option(uuidArb, { nil: null }),
	similarityAnchorRegionId: fc.option(uuidArb, { nil: null }),
	similarityTopK: validTopKArb,
	similarityModel: similarityModelArb,
	similarityScope: similarityScopeArb,
	semanticQuery: semanticQueryArb,
	limit: fc.integer({ min: 1, max: 200 }),
	offset: fc.integer({ min: 0, max: 500 }),
	sortBy: sortByArb,
	sortOrder: sortOrderArb,
	scrollY: fc.integer({ min: 0, max: 5000 }),
});

function toSearchState(history: RoundTripHistory): SearchState {
	const { fallbackSource: _fallbackSource, ...state } = history;
	return state;
}

const proWithBothAnchors: RoundTripHistory = {
	...defaultState,
	mode: "pro",
	activePresetId: 42,
	selectedSource: "source-1",
	fallbackSource: "fallback-source",
	advancedCondition: {
		type: "group",
		operator: "or",
		negate: true,
		children: [
			{
				type: "criterion",
				target: "tag",
				operator: "equals",
				value: "cat",
				negate: false,
			},
			{
				type: "criterion",
				target: "rating",
				operator: "gte",
				value: 3,
				negate: false,
			},
		],
	},
	similarityAnchorMediaId: UUID_MEDIA_A,
	similarityAnchorRegionId: UUID_REGION_A,
	similarityTopK: 45,
	similarityModel: "embeddinggemma2",
	similarityScope: "crop",
	semanticQuery: "sunset over mountains",
	limit: 50,
	offset: 100,
	sortBy: "rating",
	sortOrder: "asc",
	scrollY: 640,
};

const simpleEmptySource: RoundTripHistory = {
	...defaultState,
	mode: "simple",
	searchQuery: "cat",
	selectedSource: "",
	fallbackSource: "fallback-source",
	selectedTags: ["animal"],
	excludeTags: ["blurry"],
	similarityAnchorRegionId: UUID_REGION_B,
	similarityModel: "ccip",
	similarityScope: "media",
	semanticQuery: "portrait",
};

const proNullCondition: RoundTripHistory = {
	...defaultState,
	mode: "pro",
	advancedCondition: null,
	selectedSource: UUID_SOURCE_A,
	fallbackSource: "ignored",
	searchQuery: "stale-in-pro",
	selectedTags: ["stale-tag"],
	similarityModel: "embeddinggemma2",
	similarityScope: "all",
};

const simpleWhitespaceQuery: RoundTripHistory = {
	...defaultState,
	mode: "simple",
	searchQuery: "  night sky  ",
	selectedSource: "src-ws",
	fallbackSource: "other",
};

const roundTripLawId = "search-session-roundtrip";

oracleProperty({
	id: roundTripLawId,
	law: {
		statement:
			"Encoding a valid SearchState and decoding it preserves all session-backed filter, mode, source, sort, and similarity fields, keeps an explicitly empty selectedSource instead of using fallbackSource, and resets local navigation fields to defaultState.",
		authority:
			"encodeSearchSession / decodeSearchSession contract in session.ts and SearchState schema in schema.ts.",
		limits:
			"Generates complete pro-mode criteria (no unfinished numeric inputs) and explicit boolean negate flags; unfinished numeric pruning is verified by logic.oracle.test.ts.",
	},
	owns: [
		"src/domain/search/session.ts#encodeSearchSession",
		"src/domain/search/session.ts#decodeSearchSession",
	],
	histories: {
		arbitrary: roundTripArb,
		runs: 200,
		fixedSeeds: [97701],
		fixed: [
			{
				name: "pro mode with both anchors, embeddinggemma2, crop scope, and navigation state",
				history: proWithBothAnchors,
			},
			{
				name: "simple mode with empty selectedSource does not fall back",
				history: simpleEmptySource,
			},
			{
				name: "pro mode with null advancedCondition encodes empty group",
				history: proNullCondition,
			},
			{
				name: "simple mode trims surrounding whitespace in searchQuery",
				history: simpleWhitespaceQuery,
			},
		],
	},
	model: (history) => {
		const common = {
			activePresetId: null,
			tagMode: "and" as const,
			selectedSource: history.selectedSource,
			similarityAnchorMediaId: history.similarityAnchorMediaId,
			similarityAnchorRegionId: history.similarityAnchorRegionId,
			similarityTopK: history.similarityTopK,
			similarityModel: history.similarityModel,
			similarityScope: history.similarityScope,
			semanticQuery: history.semanticQuery,
			limit: defaultState.limit,
			offset: 0,
			sortBy: history.sortBy,
			sortOrder: history.sortOrder,
			scrollY: 0,
		};
		if (history.mode === "pro") {
			return {
				...common,
				mode: "pro" as const,
				searchQuery: "",
				selectedTags: [],
				excludeTags: [],
				selectedProjects: [],
				selectedIps: [],
				selectedCharacters: [],
				selectedAuthors: [],
				advancedCondition: history.advancedCondition ?? {
					...emptyGroup(),
					negate: false,
				},
			};
		}
		return {
			...common,
			mode: "simple" as const,
			searchQuery: history.searchQuery.trim(),
			selectedTags: history.selectedTags,
			excludeTags: history.excludeTags,
			selectedProjects: history.selectedProjects,
			selectedIps: history.selectedIps,
			selectedCharacters: history.selectedCharacters,
			selectedAuthors: history.selectedAuthors,
			advancedCondition: null,
		};
	},
	driver: (history, observe) => {
		const state = toSearchState(history);
		const decoded = outcome(() =>
			decodeSearchSession(encodeSearchSession(state), history.fallbackSource),
		);
		observe("decoded", decoded);
	},
	check: (_history, trace, expected) =>
		differs("decoded", roundTripLawId, trace[0], {
			checkpoint: "decoded",
			value: { result: expected },
		}) ?? pass,
	calibrations: [
		{
			name: "reject a dropped similarityAnchorRegionId",
			law: roundTripLawId,
			history: {
				fixed:
					"pro mode with both anchors, embeddinggemma2, crop scope, and navigation state",
			},
			corrupt: (trace) =>
				trace.map((entry) => {
					const val = entry.value as { result: SearchState | null };
					return val.result
						? {
								...entry,
								value: {
									result: { ...val.result, similarityAnchorRegionId: null },
								},
							}
						: entry;
				}),
		},
		{
			name: "reject empty selectedSource overwritten by fallbackSource",
			law: roundTripLawId,
			history: {
				fixed: "simple mode with empty selectedSource does not fall back",
			},
			corrupt: (trace) =>
				trace.map((entry) => {
					const val = entry.value as { result: SearchState | null };
					return val.result
						? {
								...entry,
								value: {
									result: {
										...val.result,
										selectedSource: "fallback-source",
									},
								},
							}
						: entry;
				}),
		},
		{
			name: "reject leaked navigation state (activePresetId/offset/scrollY)",
			law: roundTripLawId,
			history: {
				fixed:
					"pro mode with both anchors, embeddinggemma2, crop scope, and navigation state",
			},
			corrupt: (trace) =>
				trace.map((entry) => {
					const val = entry.value as { result: SearchState | null };
					return val.result
						? {
								...entry,
								value: {
									result: { ...val.result, offset: 100, scrollY: 640 },
								},
							}
						: entry;
				}),
		},
		{
			name: "reject swapped similarityModel or similarityScope",
			law: roundTripLawId,
			history: {
				fixed:
					"pro mode with both anchors, embeddinggemma2, crop scope, and navigation state",
			},
			corrupt: (trace) =>
				trace.map((entry) => {
					const val = entry.value as { result: SearchState | null };
					return val.result
						? {
								...entry,
								value: {
									result: {
										...val.result,
										similarityModel: "ccip",
										similarityScope: "all",
									},
								},
							}
						: entry;
				}),
		},
	],
});

// ---------------------------------------------------------------------------
// Law 2: Legacy, partial, and malformed session fallback
// ---------------------------------------------------------------------------

type FieldChoice<T> =
	| { kind: "present"; value: T }
	| { kind: "omit" }
	| { kind: "invalid"; value: unknown };

type FallbackHistory =
	| { kind: "malformed"; text: string; fallbackSource: string }
	| {
			kind: "object";
			fallbackSource: string;
			condition: { kind: "simple"; keyword: string } | { kind: "empty" };
			selectedSource: FieldChoice<string>;
			similarityAnchorMediaId: FieldChoice<string | null>;
			similarityAnchorRegionId: FieldChoice<string | null>;
			similarityTopK: FieldChoice<number>;
			similarityModel: FieldChoice<SimilarityModel>;
			similarityScope: FieldChoice<SimilarityScope>;
			semanticQuery: FieldChoice<string>;
	  };

function fieldChoice<T>(
	valid: fc.Arbitrary<T>,
	invalid: fc.Arbitrary<unknown>,
): fc.Arbitrary<FieldChoice<T>> {
	return fc.oneof(
		{
			weight: 2,
			arbitrary: fc.record({
				kind: fc.constant("present" as const),
				value: valid,
			}),
		},
		{ weight: 2, arbitrary: fc.record({ kind: fc.constant("omit" as const) }) },
		{
			weight: 3,
			arbitrary: fc.record({
				kind: fc.constant("invalid" as const),
				value: invalid,
			}),
		},
	);
}

const fallbackObjectArb: fc.Arbitrary<FallbackHistory> = fc.record({
	kind: fc.constant("object" as const),
	fallbackSource: sourceArb,
	condition: fc.oneof(
		fc.record({ kind: fc.constant("empty" as const) }),
		fc.record({
			kind: fc.constant("simple" as const),
			keyword: tokenArb,
		}),
	),
	selectedSource: fieldChoice(
		fc.constantFrom("", "saved-source"),
		fc.constantFrom(42, null, true),
	),
	similarityAnchorMediaId: fieldChoice(
		fc.option(uuidArb, { nil: null }),
		fc.constantFrom(42, false),
	),
	similarityAnchorRegionId: fieldChoice(
		fc.option(uuidArb, { nil: null }),
		fc.constantFrom(
			"not-a-uuid",
			"not-a-valid-uuid",
			"",
			"11111111-1111-4111-8111-11111111111z",
			123,
		),
	),
	similarityTopK: fieldChoice(
		validTopKArb,
		fc.constantFrom(0, -1, -100, 1.5, "10", null, true),
	),
	similarityModel: fieldChoice(
		similarityModelArb,
		fc.constantFrom("unknown", "unknown-model", "clip", "", 123, null),
	),
	similarityScope: fieldChoice(
		similarityScopeArb,
		fc.constantFrom("region", "unknown-scope", "faces", "", 123, null),
	),
	semanticQuery: fieldChoice(
		fc.oneof(
			fc.constant(""),
			fc.string({ maxLength: 40 }),
			fc.string({ minLength: 2001, maxLength: 2300 }),
		),
		fc.constantFrom(42, null, false),
	),
});

const malformedPayloadArb: fc.Arbitrary<FallbackHistory> = fc.record({
	kind: fc.constant("malformed" as const),
	text: fc.constantFrom(
		"{broken",
		"",
		"null",
		"[]",
		"{}",
		'{"value":null}',
		'{"similarityModel":"ccip"}',
		'{"value":{"type":"group","operator":"xor","children":[]}}',
	),
	fallbackSource: sourceArb,
});

function buildSessionJson(history: FallbackHistory): string {
	if (history.kind === "malformed") return history.text;
	const value: SearchGroup =
		history.condition.kind === "empty"
			? emptyGroup()
			: {
					type: "group",
					operator: "and",
					children: [
						{
							type: "criterion",
							target: "keyword",
							operator: "contains",
							value: history.condition.keyword,
						},
					],
				};
	const payload: Record<string, unknown> = { value };
	const entries: [string, FieldChoice<unknown>][] = [
		["selectedSource", history.selectedSource],
		["similarityAnchorMediaId", history.similarityAnchorMediaId],
		["similarityAnchorRegionId", history.similarityAnchorRegionId],
		["similarityTopK", history.similarityTopK],
		["similarityModel", history.similarityModel],
		["similarityScope", history.similarityScope],
		["semanticQuery", history.semanticQuery],
	];
	for (const [key, choice] of entries) {
		if (choice.kind === "present" || choice.kind === "invalid") {
			payload[key] = choice.value;
		}
	}
	return JSON.stringify(payload);
}

const legacyMissingAll: FallbackHistory = {
	kind: "object",
	fallbackSource: "fallback",
	condition: { kind: "simple", keyword: "legacy" },
	selectedSource: { kind: "omit" },
	similarityAnchorMediaId: { kind: "omit" },
	similarityAnchorRegionId: { kind: "omit" },
	similarityTopK: { kind: "omit" },
	similarityModel: { kind: "omit" },
	similarityScope: { kind: "omit" },
	semanticQuery: { kind: "omit" },
};

const invalidRegionUuid: FallbackHistory = {
	...legacyMissingAll,
	similarityAnchorMediaId: { kind: "present", value: UUID_MEDIA_A },
	similarityAnchorRegionId: { kind: "invalid", value: "not-a-valid-uuid" },
};

const unknownModelAndScope: FallbackHistory = {
	...legacyMissingAll,
	similarityModel: { kind: "invalid", value: "unknown-model" },
	similarityScope: { kind: "invalid", value: "unknown-scope" },
};

const overlongSemanticQuery: FallbackHistory = {
	...legacyMissingAll,
	semanticQuery: { kind: "present", value: "a".repeat(2050) },
};

const invalidTopK: FallbackHistory = {
	...legacyMissingAll,
	similarityTopK: { kind: "invalid", value: 0 },
};

const malformedJson: FallbackHistory = {
	kind: "malformed",
	text: "{broken",
	fallbackSource: "fallback",
};

const missingValueField: FallbackHistory = {
	kind: "malformed",
	text: '{"similarityModel":"ccip"}',
	fallbackSource: "fallback",
};

const fallbackLawId = "search-session-fallback";

oracleProperty({
	id: fallbackLawId,
	law: {
		statement:
			"decodeSearchSession never throws: malformed JSON or invalid/missing `value` returns null, while missing or invalid optional fields degrade to their defaults (fallbackSource, null, DEFAULT_SIMILARITY_TOP_K, 'ccip', 'all', '') and overlong semanticQuery is truncated to 2000 characters.",
		authority:
			"searchSessionSchema field-level .catch() fallbacks in session.ts.",
		limits:
			"similarityAnchorRegionId enforces UUID format whereas similarityAnchorMediaId accepts any string (or null) for legacy session compatibility.",
	},
	owns: ["src/domain/search/session.ts#decodeSearchSession"],
	histories: {
		arbitrary: fc.oneof(
			{ weight: 5, arbitrary: fallbackObjectArb },
			{ weight: 1, arbitrary: malformedPayloadArb },
		),
		runs: 220,
		fixedSeeds: [97702],
		fixed: [
			{
				name: "legacy session missing all new similarity fields uses defaults and fallbackSource",
				history: legacyMissingAll,
			},
			{
				name: "invalid UUID for similarityAnchorRegionId degrades to null",
				history: invalidRegionUuid,
			},
			{
				name: "unknown similarityModel and similarityScope degrade to ccip and all",
				history: unknownModelAndScope,
			},
			{
				name: "overlong semanticQuery (> 2000 chars) is truncated to 2000 chars",
				history: overlongSemanticQuery,
			},
			{
				name: "non-positive similarityTopK degrades to DEFAULT_SIMILARITY_TOP_K",
				history: invalidTopK,
			},
			{
				name: "malformed JSON string returns null",
				history: malformedJson,
			},
			{
				name: "missing value field returns null",
				history: missingValueField,
			},
		],
	},
	model: (history): SearchState | null => {
		if (history.kind === "malformed") return null;
		return {
			...defaultState,
			searchQuery:
				history.condition.kind === "simple" ? history.condition.keyword : "",
			selectedSource:
				history.selectedSource.kind === "present"
					? history.selectedSource.value
					: history.fallbackSource,
			similarityAnchorMediaId:
				history.similarityAnchorMediaId.kind === "present"
					? history.similarityAnchorMediaId.value
					: null,
			similarityAnchorRegionId:
				history.similarityAnchorRegionId.kind === "present"
					? history.similarityAnchorRegionId.value
					: null,
			similarityTopK:
				history.similarityTopK.kind === "present"
					? history.similarityTopK.value
					: DEFAULT_SIMILARITY_TOP_K,
			similarityModel:
				history.similarityModel.kind === "present"
					? history.similarityModel.value
					: "ccip",
			similarityScope:
				history.similarityScope.kind === "present"
					? history.similarityScope.value
					: "all",
			semanticQuery:
				history.semanticQuery.kind === "present"
					? history.semanticQuery.value.slice(0, 2000)
					: "",
		};
	},
	driver: (history, observe) => {
		const raw = buildSessionJson(history);
		observe(
			"decoded",
			outcome(() => decodeSearchSession(raw, history.fallbackSource)),
		);
	},
	check: (_history, trace, expected) =>
		differs("decoded", fallbackLawId, trace[0], {
			checkpoint: "decoded",
			value: { result: expected },
		}) ?? pass,
	calibrations: [
		{
			name: "reject accepting an invalid UUID for similarityAnchorRegionId",
			law: fallbackLawId,
			history: {
				fixed: "invalid UUID for similarityAnchorRegionId degrades to null",
			},
			corrupt: (trace) =>
				trace.map((entry) => {
					const val = entry.value as { result: SearchState | null };
					return val.result
						? {
								...entry,
								value: {
									result: {
										...val.result,
										similarityAnchorRegionId: "not-a-valid-uuid",
									},
								},
							}
						: entry;
				}),
		},
		{
			name: "reject failing to truncate an overlong semanticQuery",
			law: fallbackLawId,
			history: {
				fixed:
					"overlong semanticQuery (> 2000 chars) is truncated to 2000 chars",
			},
			corrupt: (trace) =>
				trace.map((entry) => {
					const val = entry.value as { result: SearchState | null };
					return val.result
						? {
								...entry,
								value: {
									result: {
										...val.result,
										semanticQuery: "a".repeat(2050),
									},
								},
							}
						: entry;
				}),
		},
		{
			name: "reject keeping an unknown similarityModel or similarityScope",
			law: fallbackLawId,
			history: {
				fixed:
					"unknown similarityModel and similarityScope degrade to ccip and all",
			},
			corrupt: (trace) =>
				trace.map((entry) => {
					const val = entry.value as { result: SearchState | null };
					return val.result
						? {
								...entry,
								value: {
									result: {
										...val.result,
										similarityModel: "unknown-model" as SimilarityModel,
									},
								},
							}
						: entry;
				}),
		},
		{
			name: "reject throwing instead of returning null for malformed JSON",
			law: fallbackLawId,
			history: { fixed: "malformed JSON string returns null" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: { error: "SyntaxError: Unexpected token" },
				})),
		},
	],
});

// ---------------------------------------------------------------------------
// Law 3: Search snapshot public projection
// ---------------------------------------------------------------------------

type SnapshotHistory = {
	base: RoundTripHistory;
	omitNewSimilarityFields: boolean;
	extraField: { key: string; value: string } | null;
};

const snapshotHistoryArb: fc.Arbitrary<SnapshotHistory> = fc.record({
	base: roundTripArb,
	omitNewSimilarityFields: fc.boolean(),
	extraField: fc.option(
		fc.record({
			key: fc.constantFrom("internalNote", "debugToken", "userSecret"),
			value: fc.string({ maxLength: 20 }),
		}),
		{ nil: null },
	),
});

function buildSnapshotInput(history: SnapshotHistory): Record<string, unknown> {
	const raw: Record<string, unknown> = { ...toSearchState(history.base) };
	if (history.omitNewSimilarityFields) {
		delete raw.similarityAnchorRegionId;
		delete raw.similarityModel;
		delete raw.similarityScope;
		delete raw.semanticQuery;
	}
	if (history.extraField) {
		raw[history.extraField.key] = history.extraField.value;
	}
	return raw;
}

function projectExpectedSnapshot(history: SnapshotHistory) {
	const b = history.base;
	return {
		mode: b.mode,
		searchQuery: b.searchQuery,
		selectedTags: b.selectedTags,
		excludeTags: b.excludeTags,
		tagMode: b.tagMode,
		selectedSource: b.selectedSource,
		selectedProjects: b.selectedProjects,
		selectedIps: b.selectedIps,
		selectedCharacters: b.selectedCharacters,
		selectedAuthors: b.selectedAuthors,
		advancedCondition: b.advancedCondition,
		similarityAnchorMediaId: b.similarityAnchorMediaId,
		similarityAnchorRegionId: history.omitNewSimilarityFields
			? null
			: b.similarityAnchorRegionId,
		similarityTopK: b.similarityTopK,
		similarityModel: history.omitNewSimilarityFields
			? ("ccip" as const)
			: b.similarityModel,
		similarityScope: history.omitNewSimilarityFields
			? ("all" as const)
			: b.similarityScope,
		semanticQuery: history.omitNewSimilarityFields ? "" : b.semanticQuery,
		limit: b.limit,
		sortBy: b.sortBy,
		sortOrder: b.sortOrder,
	};
}

const fullSnapshotWithExtras: SnapshotHistory = {
	base: proWithBothAnchors,
	omitNewSimilarityFields: false,
	extraField: { key: "internalNote", value: "must-be-stripped" },
};

const legacySnapshotOmittedFields: SnapshotHistory = {
	base: {
		...proWithBothAnchors,
		similarityAnchorRegionId: UUID_REGION_B,
		similarityModel: "embeddinggemma2",
		similarityScope: "crop",
		semanticQuery: "ignored-because-omitted",
	},
	omitNewSimilarityFields: true,
	extraField: null,
};

const snapshotLawId = "search-snapshot-projection";

oracleProperty({
	id: snapshotLawId,
	law: {
		statement:
			"searchSnapshotStateSchema and safeSearchSnapshotStateSchema preserve all 20 query and similarity fields identically, default omitted PR #977 similarity fields (null, 'ccip', 'all', ''), and strip activePresetId, offset, scrollY, and any unknown extra keys.",
		authority:
			"searchSnapshotStateSchema and safeSearchSnapshotStateSchema in history.ts.",
		limits:
			"Validates state projection schemas; snapshot fingerprinting and persistence are outside this law.",
	},
	owns: [
		"src/domain/search/history.ts#searchSnapshotStateSchema",
		"src/domain/search/history.ts#safeSearchSnapshotStateSchema",
	],
	histories: {
		arbitrary: snapshotHistoryArb,
		runs: 180,
		fixedSeeds: [97703],
		fixed: [
			{
				name: "full SearchState with all similarity fields and extra keys strips UI and internal keys",
				history: fullSnapshotWithExtras,
			},
			{
				name: "legacy snapshot omitting new similarity fields applies defaults",
				history: legacySnapshotOmittedFields,
			},
		],
	},
	model: (history) => {
		const projected = projectExpectedSnapshot(history);
		return {
			snapshot: projected,
			safe: projected,
		};
	},
	driver: (history, observe) => {
		const input = buildSnapshotInput(history);
		observe(
			"snapshot",
			outcome(() => searchSnapshotStateSchema.assert(input)),
		);
		observe(
			"safe",
			outcome(() => safeSearchSnapshotStateSchema.assert(input)),
		);
	},
	check: (_history, trace, expected) =>
		differs("snapshot", snapshotLawId, trace[0], {
			checkpoint: "snapshot",
			value: { result: expected.snapshot },
		}) ??
		differs("safe", snapshotLawId, trace[1], {
			checkpoint: "safe",
			value: { result: expected.safe },
		}) ??
		pass,
	calibrations: [
		{
			name: "reject leaking activePresetId, offset, or scrollY into safe snapshot",
			law: snapshotLawId,
			history: {
				fixed:
					"full SearchState with all similarity fields and extra keys strips UI and internal keys",
			},
			corrupt: (trace) =>
				trace.map((entry) => {
					if (entry.checkpoint !== "safe") return entry;
					const val = entry.value as { result: Record<string, unknown> };
					return {
						...entry,
						value: {
							result: { ...val.result, activePresetId: 42, offset: 100 },
						},
					};
				}),
		},
		{
			name: "reject dropping similarityAnchorRegionId from snapshot projection",
			law: snapshotLawId,
			history: {
				fixed:
					"full SearchState with all similarity fields and extra keys strips UI and internal keys",
			},
			corrupt: (trace) =>
				trace.map((entry) => {
					const val = entry.value as { result: Record<string, unknown> };
					const { similarityAnchorRegionId: _dropped, ...rest } = val.result;
					return { ...entry, value: { result: rest } };
				}),
		},
		{
			name: "reject leaking an unexpected extra field into safe snapshot",
			law: snapshotLawId,
			history: {
				fixed:
					"full SearchState with all similarity fields and extra keys strips UI and internal keys",
			},
			corrupt: (trace) =>
				trace.map((entry) => {
					if (entry.checkpoint !== "safe") return entry;
					const val = entry.value as { result: Record<string, unknown> };
					return {
						...entry,
						value: {
							result: { ...val.result, internalNote: "must-be-stripped" },
						},
					};
				}),
		},
	],
});

// ---------------------------------------------------------------------------
// Law 4: Similar media request contract
// ---------------------------------------------------------------------------

type SimilarRequestFieldKey =
	| "anchorMediaId"
	| "anchorRegionId"
	| "model"
	| "scope"
	| "mediaSourceId"
	| "topK"
	| "limit"
	| "offset";

type SimilarRequestRaw = {
	anchorMediaId?: unknown;
	anchorRegionId?: unknown;
	model?: unknown;
	scope?: unknown;
	mediaSourceId?: unknown;
	topK?: unknown;
	limit?: unknown;
	offset?: unknown;
	corruptKey?: SimilarRequestFieldKey;
	corruptValue?: unknown;
};

const similarRequestValidRawArb: fc.Arbitrary<SimilarRequestRaw> = fc.record(
	{
		anchorMediaId: uuidArb,
		anchorRegionId: uuidArb,
		model: similarityModelArb,
		scope: similarityScopeArb,
		mediaSourceId: uuidArb,
		topK: validTopKArb,
		limit: fc.integer({ min: 1, max: 200 }),
		offset: fc.integer({ min: 0, max: 1000 }),
	},
	{ requiredKeys: [] },
);

const similarRequestCorruptRawArb: fc.Arbitrary<SimilarRequestRaw> = fc.record(
	{
		anchorMediaId: uuidArb,
		anchorRegionId: uuidArb,
		model: similarityModelArb,
		scope: similarityScopeArb,
		mediaSourceId: uuidArb,
		topK: validTopKArb,
		limit: fc.integer({ min: 1, max: 200 }),
		offset: fc.integer({ min: 0, max: 1000 }),
		corruptKey: fc.constantFrom<SimilarRequestFieldKey>(
			"anchorMediaId",
			"anchorRegionId",
			"model",
			"scope",
			"mediaSourceId",
			"topK",
			"limit",
			"offset",
		),
		corruptValue: fc.constantFrom(
			"bad-uuid",
			"",
			null,
			0,
			-1,
			201,
			1.5,
			"unknown",
		),
	},
	{ requiredKeys: ["corruptKey", "corruptValue"] },
);

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(value: unknown): value is string {
	return typeof value === "string" && UUID_REGEX.test(value);
}

function isValidModel(value: unknown): value is SimilarityModel {
	return value === "ccip" || value === "embeddinggemma2";
}

function isValidScope(value: unknown): value is SimilarityScope {
	return value === "all" || value === "media" || value === "crop";
}

function isValidIntInRange(
	value: unknown,
	min: number,
	max = Number.POSITIVE_INFINITY,
): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= min &&
		value <= max
	);
}

function buildSimilarRequestInput(
	raw: SimilarRequestRaw,
): Record<string, unknown> {
	const input: Record<string, unknown> = {};
	const keys: SimilarRequestFieldKey[] = [
		"anchorMediaId",
		"anchorRegionId",
		"model",
		"scope",
		"mediaSourceId",
		"topK",
		"limit",
		"offset",
	];
	for (const key of keys) {
		if (raw[key] !== undefined) {
			input[key] = raw[key];
		}
	}
	if (raw.corruptKey !== undefined) {
		input[raw.corruptKey] = raw.corruptValue;
	}
	return input;
}

const similarRequestLawId = "similar-media-request-contract";

oracleProperty({
	id: similarRequestLawId,
	law: {
		statement:
			"similarMediaRequestSchema accepts iff at least one of anchorMediaId or anchorRegionId is a valid UUID, every supplied optional field is valid, and integer bounds hold (topK >= 1, 1 <= limit <= 200, offset >= 0); accepted outputs apply exact defaults (model: 'ccip', topK: 1000, limit: 20, offset: 0).",
		authority:
			"similarMediaRequestSchema in packages/core/src/domain/tagging/schemas.ts.",
		limits:
			"Covers valid requests, missing-anchor requests, and single-field invalid perturbations across all request fields.",
	},
	owns: ["src/domain/tagging/schemas.ts#similarMediaRequestSchema"],
	histories: {
		arbitrary: fc.oneof(
			{ weight: 1, arbitrary: similarRequestValidRawArb },
			{ weight: 1, arbitrary: similarRequestCorruptRawArb },
		),
		runs: 240,
		fixedSeeds: [97704],
		fixed: [
			{
				name: "media anchor only with all defaults",
				history: { anchorMediaId: UUID_MEDIA_A },
			},
			{
				name: "region anchor only with explicit embeddinggemma2 and crop scope",
				history: {
					anchorRegionId: UUID_REGION_A,
					model: "embeddinggemma2",
					scope: "crop",
					mediaSourceId: UUID_SOURCE_A,
				},
			},
			{
				name: "both anchors at exact numeric boundaries (topK=1, limit=200, offset=0)",
				history: {
					anchorMediaId: UUID_MEDIA_B,
					anchorRegionId: UUID_REGION_B,
					topK: 1,
					limit: 200,
					offset: 0,
				},
			},
			{
				name: "neither anchorMediaId nor anchorRegionId is rejected",
				history: { model: "ccip", topK: 100, limit: 20, offset: 0 },
			},
			{
				name: "limit=201 is rejected",
				history: {
					anchorMediaId: UUID_MEDIA_A,
					corruptKey: "limit",
					corruptValue: 201,
				},
			},
			{
				name: "limit=0 is rejected",
				history: {
					anchorMediaId: UUID_MEDIA_A,
					corruptKey: "limit",
					corruptValue: 0,
				},
			},
			{
				name: "topK=0 is rejected",
				history: {
					anchorRegionId: UUID_REGION_A,
					corruptKey: "topK",
					corruptValue: 0,
				},
			},
			{
				name: "offset=-1 is rejected",
				history: {
					anchorRegionId: UUID_REGION_A,
					corruptKey: "offset",
					corruptValue: -1,
				},
			},
			{
				name: "invalid anchorRegionId UUID is rejected even when anchorMediaId is valid",
				history: {
					anchorMediaId: UUID_MEDIA_A,
					corruptKey: "anchorRegionId",
					corruptValue: "bad-uuid",
				},
			},
		],
	},
	resolve: buildSimilarRequestInput,
	model: (input) => {
		const {
			anchorMediaId,
			anchorRegionId,
			model,
			scope,
			mediaSourceId,
			topK,
			limit,
			offset,
		} = input;

		const anchorMediaOk =
			anchorMediaId === undefined || isValidUuid(anchorMediaId);
		const anchorRegionOk =
			anchorRegionId === undefined || isValidUuid(anchorRegionId);
		const hasAnchor = Boolean(anchorMediaId || anchorRegionId);
		const modelOk = model === undefined || isValidModel(model);
		const scopeOk = scope === undefined || isValidScope(scope);
		const sourceOk = mediaSourceId === undefined || isValidUuid(mediaSourceId);
		const topKOk = topK === undefined || isValidIntInRange(topK, 1);
		const limitOk = limit === undefined || isValidIntInRange(limit, 1, 200);
		const offsetOk = offset === undefined || isValidIntInRange(offset, 0);

		if (!(
			anchorMediaOk &&
			anchorRegionOk &&
			hasAnchor &&
			modelOk &&
			scopeOk &&
			sourceOk &&
			topKOk &&
			limitOk &&
			offsetOk
		)) {
			return { success: false };
		}

		const data: Record<string, unknown> = {
			model: model ?? "ccip",
			topK: topK ?? 1000,
			limit: limit ?? 20,
			offset: offset ?? 0,
		};
		if (scope !== undefined) data.scope = scope;
		if (anchorMediaId !== undefined) data.anchorMediaId = anchorMediaId;
		if (anchorRegionId !== undefined) data.anchorRegionId = anchorRegionId;
		if (mediaSourceId !== undefined) data.mediaSourceId = mediaSourceId;
		return { success: true, data };
	},
	driver: (input, observe) => {
		const parsed = similarMediaRequestSchema(input);
		observe(
			"parsed",
			parsed instanceof type.errors
				? { success: false }
				: { success: true, data: parsed },
		);
	},
	check: (_input, trace, expected) =>
		differs("parsed", similarRequestLawId, trace[0], {
			checkpoint: "parsed",
			value: expected,
		}) ?? pass,
	calibrations: [
		{
			name: "reject accepting a request with neither anchor",
			law: similarRequestLawId,
			history: {
				fixed: "neither anchorMediaId nor anchorRegionId is rejected",
			},
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: {
						success: true,
						data: { model: "ccip", topK: 100, limit: 20, offset: 0 },
					},
				})),
		},
		{
			name: "reject accepting limit above 200",
			law: similarRequestLawId,
			history: { fixed: "limit=201 is rejected" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: {
						success: true,
						data: {
							model: "ccip",
							anchorMediaId: UUID_MEDIA_A,
							topK: 1000,
							limit: 201,
							offset: 0,
						},
					},
				})),
		},
		{
			name: "reject wrong default topK or model",
			law: similarRequestLawId,
			history: { fixed: "media anchor only with all defaults" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: {
						success: true,
						data: {
							model: "embeddinggemma2",
							anchorMediaId: UUID_MEDIA_A,
							topK: 100,
							limit: 20,
							offset: 0,
						},
					},
				})),
		},
	],
});

// ---------------------------------------------------------------------------
// Law 5: Similar media score contract
// ---------------------------------------------------------------------------

type SimilarScoreRaw = {
	mediaId?: unknown;
	cosineDistance?: unknown;
	matchedRegionId?: unknown;
	matchedKind?: unknown;
};

const similarScoreArb: fc.Arbitrary<SimilarScoreRaw> = fc.record(
	{
		mediaId: fc.oneof(
			{ weight: 4, arbitrary: uuidArb },
			{ weight: 1, arbitrary: fc.constantFrom("not-a-uuid", "", null) },
		),
		cosineDistance: fc.oneof(
			{
				weight: 4,
				arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }),
			},
			{
				weight: 1,
				arbitrary: fc.constantFrom(
					Number.NaN,
					Number.POSITIVE_INFINITY,
					Number.NEGATIVE_INFINITY,
					"0.1",
					null,
				),
			},
		),
		matchedRegionId: fc.oneof(
			{ weight: 3, arbitrary: fc.option(uuidArb, { nil: null }) },
			{ weight: 1, arbitrary: fc.constantFrom("bad-uuid", 42, false) },
		),
		matchedKind: fc.oneof(
			{ weight: 3, arbitrary: fc.constantFrom("full", "manual", "person") },
			{ weight: 1, arbitrary: fc.constantFrom("auto", "crop", "", null, 1) },
		),
	},
	{ requiredKeys: [] },
);

function buildSimilarScoreInput(raw: SimilarScoreRaw): Record<string, unknown> {
	const input: Record<string, unknown> = {};
	if (raw.mediaId !== undefined) input.mediaId = raw.mediaId;
	if (raw.cosineDistance !== undefined)
		input.cosineDistance = raw.cosineDistance;
	if (raw.matchedRegionId !== undefined)
		input.matchedRegionId = raw.matchedRegionId;
	if (raw.matchedKind !== undefined) input.matchedKind = raw.matchedKind;
	return input;
}

const scoreLawId = "similar-media-score-contract";

oracleProperty({
	id: scoreLawId,
	law: {
		statement:
			"similarMediaScoreSchema accepts iff mediaId is a valid UUID, cosineDistance is a finite number, optional matchedRegionId is a valid UUID or null, and optional matchedKind is one of 'full', 'manual', or 'person'.",
		authority:
			"similarMediaScoreSchema in packages/core/src/domain/tagging/schemas.ts.",
		limits: "Validates score DTO parsing and optional region match metadata.",
	},
	owns: ["src/domain/tagging/schemas.ts#similarMediaScoreSchema"],
	histories: {
		arbitrary: similarScoreArb,
		runs: 160,
		fixedSeeds: [97705],
		fixed: [
			{
				name: "valid score with region match metadata",
				history: {
					mediaId: UUID_MEDIA_A,
					cosineDistance: 0.25,
					matchedRegionId: UUID_REGION_A,
					matchedKind: "person",
				},
			},
			{
				name: "valid score with null matchedRegionId and omitted matchedKind",
				history: {
					mediaId: UUID_MEDIA_B,
					cosineDistance: 0,
					matchedRegionId: null,
				},
			},
			{
				name: "unknown matchedKind is rejected",
				history: {
					mediaId: UUID_MEDIA_A,
					cosineDistance: 0.5,
					matchedKind: "auto",
				},
			},
		],
	},
	resolve: buildSimilarScoreInput,
	model: (input) => {
		const mediaOk = isValidUuid(input.mediaId);
		const distanceOk =
			typeof input.cosineDistance === "number" &&
			Number.isFinite(input.cosineDistance);
		const regionOk =
			input.matchedRegionId === undefined ||
			input.matchedRegionId === null ||
			isValidUuid(input.matchedRegionId);
		const kindOk =
			input.matchedKind === undefined ||
			input.matchedKind === "full" ||
			input.matchedKind === "manual" ||
			input.matchedKind === "person";

		if (!(mediaOk && distanceOk && regionOk && kindOk)) {
			return { success: false };
		}
		return { success: true, data: input };
	},
	driver: (input, observe) => {
		const parsed = similarMediaScoreSchema(input);
		observe(
			"parsed",
			parsed instanceof type.errors
				? { success: false }
				: { success: true, data: parsed },
		);
	},
	check: (_input, trace, expected) =>
		differs("parsed", scoreLawId, trace[0], {
			checkpoint: "parsed",
			value: expected,
		}) ?? pass,
	calibrations: [
		{
			name: "reject accepting unknown matchedKind",
			law: scoreLawId,
			history: { fixed: "unknown matchedKind is rejected" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: {
						success: true,
						data: {
							mediaId: UUID_MEDIA_A,
							cosineDistance: 0.5,
							matchedKind: "auto",
						},
					},
				})),
		},
	],
});
