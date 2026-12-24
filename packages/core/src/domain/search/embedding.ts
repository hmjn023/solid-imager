import "../../ark.config";
import { type } from "arktype";

/** Model identifier used to partition current CCIP vectors. */
export const CCIP_MODEL = "ccip-caformer-24-randaug-pruned";
/** Version of the current CCIP embedding space. */
export const CCIP_EMBEDDING_VERSION = 1;

/** Dimensions, model identifier and format version used for stored embeddings. */
export const EMBEDDING_GEMMA_DIMENSIONS = 768;
export const EMBEDDING_GEMMA_MODEL = "embeddinggemma-2-q8-768";
export const EMBEDDING_GEMMA_VERSION = 1;

export const similarityModelSchema = type("'ccip' | 'embeddinggemma2'");
export type SimilarityModel = typeof similarityModelSchema.infer;

export const similarityScopeSchema = type("'all' | 'media' | 'crop'");
export type SimilarityScope = typeof similarityScopeSchema.infer;

/** A 768-component embedding with at least one nonzero component. */
export const embeddingVectorSchema = type("number[]")
	.exactlyLength(EMBEDDING_GEMMA_DIMENSIONS)
	.narrow(
		(vector, ctx) =>
			// ArkType 3.0.11 probes narrow predicates with undefined during output JSON Schema generation.
			(Array.isArray(vector) && vector.some((value) => value !== 0)) ||
			ctx.reject({ message: "Embedding must have nonzero norm" }),
	);
export const embeddingResponseSchema = type({
	feature: embeddingVectorSchema,
});
/** Text to embed, trimmed before validation; must contain 1–2000 characters. */
export const embeddingTextRequestSchema = type({
	text: type("string.trim").to("1 <= string <= 2000"),
});
/**
 * Semantic search input. `topK` selects candidates (default 1000); `limit`
 * (1–200, default 20) and nonnegative `offset` (default 0) page the results.
 */
export const semanticSearchRequestSchema = embeddingTextRequestSchema.merge({
	"mediaSourceId?": "string.uuid",
	topK: "1 <= number.integer <= 9007199254740991 = 1000",
	limit: "1 <= number.integer <= 200 = 20",
	offset: "0 <= number.integer <= 9007199254740991 = 0",
});
export type SemanticSearchRequest = typeof semanticSearchRequestSchema.infer;

/** Background extraction input; force requests regeneration of an existing embedding. */
export const embeddingExtractionPayloadSchema = type({
	mediaId: "string.uuid",
	force: "boolean = false",
});
