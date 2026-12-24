import "../../ark.config";
import { type } from "arktype";
import { mediaSortSchema } from "./sort";
import { searchGroupSchema } from "./criteria";
import { similarityModelSchema, similarityScopeSchema } from "./embedding";

export const searchModeSchema = type("'simple' | 'pro'");
export const searchSortOrderSchema = type("'asc' | 'desc'");
export const similarityTopKSchema = type(
	"1 <= number.integer <= 9007199254740991",
);

/** Search UI state shared across simple, advanced and similarity search modes. */
export const searchStateSchema = type({
	// Modes
	mode: searchModeSchema,
	activePresetId: "number | null",

	// Filters (Simple Mode)
	searchQuery: "string",
	selectedTags: "string[]",
	excludeTags: "string[]",
	tagMode: "'and' | 'or'",
	selectedSource: "string",
	selectedProjects: "string[]",
	selectedIps: "string[]",
	selectedCharacters: "string[]",
	selectedAuthors: "string[]",

	// Filters (Pro Mode)
	advancedCondition: searchGroupSchema.or("null"),

	// Similarity ordering
	similarityAnchorMediaId: "string.uuid | null",
	similarityAnchorRegionId: "string.uuid | null = null",
	similarityTopK: similarityTopKSchema,
	similarityModel: similarityModelSchema.default("ccip"),
	similarityScope: similarityScopeSchema.default("all"),
	semanticQuery: "string <= 2000 = ''",

	// Pagination
	limit: "number",
	offset: "number",

	// Sorting
	sortBy: mediaSortSchema,
	sortOrder: searchSortOrderSchema,

	// Scroll Position
	scrollY: "number",
});

export type SearchState = typeof searchStateSchema.infer;

/** Default number of similarity candidates considered before pagination. */
export const DEFAULT_SIMILARITY_TOP_K = 1000;

/** Initial search state used before applying saved or session state. */
export const defaultState: SearchState = {
	mode: "simple",
	activePresetId: null,
	searchQuery: "",
	selectedTags: [],
	excludeTags: [],
	tagMode: "and",
	selectedSource: "",
	selectedProjects: [],
	selectedIps: [],
	selectedCharacters: [],
	selectedAuthors: [],
	advancedCondition: null,
	similarityAnchorMediaId: null,
	similarityAnchorRegionId: null,
	similarityTopK: DEFAULT_SIMILARITY_TOP_K,
	similarityModel: "ccip",
	similarityScope: "all",
	semanticQuery: "",
	limit: 20,
	offset: 0,
	sortBy: "date",
	sortOrder: "desc",
	scrollY: 0,
};
