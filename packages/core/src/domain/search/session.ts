import "../../ark.config";
import { type } from "arktype";
import { searchGroupSchema } from "./criteria";
import { similarityModelSchema, similarityScopeSchema } from "./embedding";
import {
	getSearchConditionFromState,
	prepareSearchConditionState,
} from "./logic";
import {
	DEFAULT_SIMILARITY_TOP_K,
	defaultState,
	searchModeSchema,
	searchSortOrderSchema,
	similarityTopKSchema,
	type SearchState,
} from "./schema";
import { mediaSortSchema } from "./sort";

const nullableUuidSchema = type("string.uuid | null");

// Keep the existing storage keys and accept sessions written before the
// source, mode, and similarity fields were recorded.
const searchSessionSchema = type({
	value: searchGroupSchema,
	"mode?": searchModeSchema,
	"sort?": mediaSortSchema,
	"order?": searchSortOrderSchema,
	"selectedSource?": type("unknown").pipe((v) =>
		typeof v === "string" ? v : undefined,
	),
	similarityAnchorMediaId: type("unknown")
		.pipe((v) => (typeof v === "string" || v === null ? v : null))
		.default(null),
	similarityAnchorRegionId: type("unknown")
		.pipe((v) => {
			const out = nullableUuidSchema(v);
			return out instanceof type.errors ? null : out;
		})
		.default(null),
	similarityTopK: type("unknown")
		.pipe((v) => {
			const out = similarityTopKSchema(v);
			return out instanceof type.errors ? defaultState.similarityTopK : out;
		})
		.default(DEFAULT_SIMILARITY_TOP_K),
	similarityModel: type("unknown")
		.pipe((v) => {
			const out = similarityModelSchema(v);
			return out instanceof type.errors ? defaultState.similarityModel : out;
		})
		.default("ccip"),
	similarityScope: type("unknown")
		.pipe((v) => {
			const out = similarityScopeSchema(v);
			return out instanceof type.errors ? defaultState.similarityScope : out;
		})
		.default("all"),
	semanticQuery: type("unknown")
		.pipe((v) =>
			typeof v === "string" ? v.slice(0, 2000) : defaultState.semanticQuery,
		)
		.default(""),
});

export function encodeSearchSession(state: SearchState): string {
	const data: typeof searchSessionSchema.infer = {
		value: getSearchConditionFromState(state) ?? {
			type: "group",
			operator: "and",
			children: [],
		},
		mode: state.mode,
		sort: state.sortBy,
		order: state.sortOrder,
		selectedSource: state.selectedSource,
		similarityAnchorMediaId: state.similarityAnchorMediaId,
		similarityAnchorRegionId: state.similarityAnchorRegionId,
		similarityTopK: state.similarityTopK,
		similarityModel: state.similarityModel,
		similarityScope: state.similarityScope,
		semanticQuery: state.semanticQuery,
	};
	return JSON.stringify(data);
}

export function decodeSearchSession(
	text: string,
	fallbackSource: string,
): SearchState | null {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return null;
	}

	const session = searchSessionSchema(value);
	if (session instanceof type.errors) return null;

	return {
		...defaultState,
		...prepareSearchConditionState(session, defaultState.mode),
		selectedSource: session.selectedSource ?? fallbackSource,
		similarityAnchorMediaId: session.similarityAnchorMediaId,
		similarityAnchorRegionId: session.similarityAnchorRegionId,
		similarityTopK: session.similarityTopK,
		similarityModel: session.similarityModel,
		similarityScope: session.similarityScope,
		semanticQuery: session.semanticQuery,
	};
}
