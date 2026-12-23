import * as ark from "../../validation";
import { mediaSortSchema } from "./sort";
import { searchGroupSchema } from "./criteria";
import { similarityModelSchema, similarityScopeSchema } from "./embedding";

/** Search UI state shared across simple, advanced and similarity search modes. */
export const searchStateSchema = ark.object({
	// Modes
	mode: ark.enum(["simple", "pro"]),
	activePresetId: ark.number().nullable(),

	// Filters (Simple Mode)
	searchQuery: ark.string(),
	selectedTags: ark.array(ark.string()),
	excludeTags: ark.array(ark.string()),
	tagMode: ark.enum(["and", "or"]),
	selectedSource: ark.string(),
	selectedProjects: ark.array(ark.string()),
	selectedIps: ark.array(ark.string()),
	selectedCharacters: ark.array(ark.string()),
	selectedAuthors: ark.array(ark.string()),

	// Filters (Pro Mode)
	advancedCondition: searchGroupSchema.nullable(),

	// Similarity ordering
	similarityAnchorMediaId: ark.uuid().nullable(),
	similarityAnchorRegionId: ark.uuid().nullable().default(null),
	similarityTopK: ark.number().int().min(1),
	similarityModel: similarityModelSchema.default("ccip"),
	similarityScope: similarityScopeSchema.default("all"),
	semanticQuery: ark.string().max(2000).default(""),

	// Pagination
	limit: ark.number(),
	offset: ark.number(),

	// Sorting
	sortBy: mediaSortSchema,
	sortOrder: ark.enum(["asc", "desc"]),

	// Scroll Position
	scrollY: ark.number(),
});

export type SearchState = ark.Output<typeof searchStateSchema>;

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
