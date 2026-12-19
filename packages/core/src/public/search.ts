export type { SearchSnapshotRepository } from "../domain/repositories/search-snapshot-repository";
export type {
	SemanticSearchRequest,
	SimilarityModel,
	SimilarityScope,
} from "../domain/search/embedding";
export {
	CCIP_MODEL,
	CCIP_EMBEDDING_VERSION,
	EMBEDDING_GEMMA_DIMENSIONS,
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	embeddingExtractionPayloadSchema,
	embeddingResponseSchema,
	embeddingTextRequestSchema,
	embeddingVectorSchema,
	semanticSearchRequestSchema,
	similarityModelSchema,
	similarityScopeSchema,
} from "../domain/search/embedding";
export type {
	SafeSearchSnapshot,
	SearchSnapshot,
	SearchSnapshotState,
} from "../domain/search/history";
export {
	captureSearchSnapshotRequestSchema,
	captureSearchSnapshotResponseSchema,
	safeSearchSnapshotSchema,
	searchSnapshotSchema,
	searchSnapshotStateSchema,
} from "../domain/search/history";
export {
	calculateNextModeState,
	getSearchConditionFromState,
	preparePresetState,
} from "../domain/search/logic";
export type { SearchState } from "../domain/search/schema";
export {
	DEFAULT_SIMILARITY_TOP_K,
	defaultState,
	searchStateSchema,
} from "../domain/search/schema";
export type { SearchGroup, SearchCriterion } from "../domain/search/criteria";
export { searchGroupSchema } from "../domain/search/criteria";
export type { MediaSort } from "../domain/search/sort";
export {
	decodeSearchSession,
	encodeSearchSession,
} from "../domain/search/session";
