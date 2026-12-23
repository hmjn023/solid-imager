import * as ark from "../../validation";

/** Model identifier used to partition current CCIP vectors. */
export const CCIP_MODEL = "ccip-caformer-24-randaug-pruned";
/** Version of the current CCIP embedding space. */
export const CCIP_EMBEDDING_VERSION = 1;

/** Dimensions, model identifier and format version used for stored embeddings. */
export const EMBEDDING_GEMMA_DIMENSIONS = 768;
export const EMBEDDING_GEMMA_MODEL = "embeddinggemma-2-q8-768";
export const EMBEDDING_GEMMA_VERSION = 1;

export const similarityModelSchema = ark.enum(["ccip", "embeddinggemma2"]);
export type SimilarityModel = ark.Output<typeof similarityModelSchema>;

export const similarityScopeSchema = ark.enum(["all", "media", "crop"]);
export type SimilarityScope = ark.Output<typeof similarityScopeSchema>;

/** A 768-component embedding with at least one nonzero component. */
export const embeddingVectorSchema = ark
	.array(ark.number())
	.length(EMBEDDING_GEMMA_DIMENSIONS)
	.refine(
		(vector) => vector.some((value) => value !== 0),
		"Embedding must have nonzero norm",
	);
export const embeddingResponseSchema = ark.object({
	feature: embeddingVectorSchema,
});
/** Text to embed, trimmed before validation; must contain 1–2000 characters. */
export const embeddingTextRequestSchema = ark.object({
	text: ark.string().trim().min(1).max(2000),
});
/**
 * Semantic search input. `topK` selects candidates (default 1000); `limit`
 * (1–200, default 20) and nonnegative `offset` (default 0) page the results.
 */
export const semanticSearchRequestSchema = embeddingTextRequestSchema.extend({
	mediaSourceId: ark.uuid().optional(),
	topK: ark.number().int().min(1).default(1000),
	limit: ark.number().int().min(1).max(200).default(20),
	offset: ark.number().int().nonnegative().default(0),
});
export type SemanticSearchRequest = ark.Output<
	typeof semanticSearchRequestSchema
>;

/** Background extraction input; force requests regeneration of an existing embedding. */
export const embeddingExtractionPayloadSchema = ark.object({
	mediaId: ark.uuid(),
	force: ark.boolean().default(false),
});
