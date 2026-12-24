import "../../ark.config";
import { type } from "arktype";
import {
	similarityModelSchema,
	similarityScopeSchema,
} from "../search/embedding";
import {
	coercedDateSchema,
	isSafeRecord,
	strictDateSchema,
	toDate,
} from "../shared/primitives";

const numberRecordSchema = type({
	"+": "ignore",
	"[string]": "number",
}).narrow(isSafeRecord);

const stringRecordSchema = type({
	"+": "ignore",
	"[string]": "string",
}).narrow(isSafeRecord);

const stringArrayRecordSchema = type({
	"+": "ignore",
	"[string]": "string[]",
})
	.narrow(isSafeRecord)
	.to({ "+": "ignore", "[string]": "string[]" });

const optionalCoercedDateSchema = type("unknown")
	.pipe((value) => (value === undefined ? undefined : toDate(value)))
	.to(strictDateSchema.or("undefined"))
	.configure({
		jsonSchema: {
			type: "string",
			format: "date-time",
			"x-native-type": "date",
		},
	});

/** AI service availability, connection mode, latency and check time. */
export const aiHealthResponseSchema = type({
	status: "'available' | 'unavailable'",
	mode: "'local' | 'remote'",
	latencyMs: "0 <= number.integer <= 9007199254740991 | null",
	message: "string | null",
	checkedAt: coercedDateSchema,
});
export type AiHealthResponse = typeof aiHealthResponseSchema.infer;

/** Model scores grouped by general, rating and tag categories. */
export const oppaiOracleResponseSchema = type({
	general: numberRecordSchema,
	rating: numberRecordSchema,
	tag: numberRecordSchema,
});

export type OppaiOracleResponse = typeof oppaiOracleResponseSchema.infer;

/** Predicted tag scores, attributes, IP names and their tag mappings. */
export const taggingResponseSchema = type({
	general: numberRecordSchema,
	character: numberRecordSchema,
	/** Maps each detected tag name to its model-provided category. */
	attributes: stringRecordSchema.default(() => ({})),
	ips: "string[]",
	ips_mapping: stringArrayRecordSchema,
});

export type TaggingResponse = typeof taggingResponseSchema.infer;

/** CCIP feature vector extracted from an image. */
export const ccipFeatureResponseSchema = type({
	feature: "number[]",
});

export type CcipFeatureResponse = typeof ccipFeatureResponseSchema.infer;

/** Difference calculated between two CCIP features. */
export const ccipDifferenceResponseSchema = type({
	difference: "number",
});

export type CcipDifferenceResponse = typeof ccipDifferenceResponseSchema.infer;

// Request schemas for API
export const tagImageRequestSchema = type({
	"mediaSourceId?": "string",
	"mediaId?": "string",
});

export const ccipFeatureRequestSchema = type({
	"mediaSourceId?": "string",
	"mediaId?": "string",
});

export const ccipDifferenceRequestSchema = type({
	feature1: "number[]",
	feature2: "number[]",
});

const ccipFeatureVectorSchema = type("number[] == 768");

/** A 768-dimensional feature and candidate vectors to compare against it. */
export const ccipDistancesRequestSchema = type({
	feature: ccipFeatureVectorSchema,
	candidates: ccipFeatureVectorSchema.array(),
});

/** Distances corresponding to the request candidates. */
export const ccipDistancesResponseSchema = type({
	distances: "number[]",
});

/** Extraction status and optional job, model, timestamp or failure details. */
export const ccipVectorStatusSchema = type({
	status: "'missing' | 'processing' | 'ready' | 'stale' | 'failed'",
	"jobId?": "string.uuid",
	"model?": "string",
	"extractedAt?": optionalCoercedDateSchema,
	"error?": "string",
});

export type CcipVectorStatus = typeof ccipVectorStatusSchema.infer;

/** Requests extraction for one media item; force defaults to false. */
export const ccipExtractionRequestSchema = type({
	mediaSourceId: "string.uuid",
	mediaId: "string.uuid",
	force: "boolean = false",
});

/** Requests extraction across sources or within an optional source. */
export const batchCcipExtractionRequestSchema = type({
	force: "boolean = false",
	"mediaSourceId?": "string.uuid",
});

export const startCcipExtractionResponseSchema = type({
	success: "boolean",
	message: "string",
	jobId: "string.uuid",
});

export const mediaCcipResponseSchema =
	startCcipExtractionResponseSchema.partial("jobId");
export type MediaCcipResponse = typeof mediaCcipResponseSchema.infer;
export type StartCcipExtractionResponse =
	typeof startCcipExtractionResponseSchema.infer;

const similarMediaRequestOutputSchema = type({
	model: similarityModelSchema,
	"scope?": similarityScopeSchema,
	"anchorMediaId?": "string.uuid",
	"anchorRegionId?": "string.uuid",
	"mediaSourceId?": "string.uuid",
	topK: "1 <= number.integer <= 9007199254740991",
	limit: "1 <= number.integer <= 200",
	offset: "0 <= number.integer <= 9007199254740991",
});

/**
 * Similarity search options. The model defaults to CCIP, `topK` to 1000,
 * `limit` to 20 (maximum 200), and `offset` to zero.
 */
export const similarMediaRequestSchema = type({
	model: similarityModelSchema.default("ccip"),
	"scope?": similarityScopeSchema,
	"anchorMediaId?": "string.uuid",
	"anchorRegionId?": "string.uuid",
	"mediaSourceId?": "string.uuid",
	topK: "1 <= number.integer <= 9007199254740991 = 1000",
	limit: "1 <= number.integer <= 200 = 20",
	offset: "0 <= number.integer <= 9007199254740991 = 0",
})
	.narrow(
		(input, ctx) =>
			Boolean(input.anchorMediaId || input.anchorRegionId) ||
			ctx.reject({
				message: "Either anchorMediaId or anchorRegionId is required",
			}),
	)
	.to(similarMediaRequestOutputSchema);

/** Cosine distance and optional region match details for a media item in similarity search results. */
export const similarMediaScoreSchema = type({
	mediaId: "string.uuid",
	cosineDistance: "number",
	"matchedRegionId?": "string.uuid | null",
	"matchedKind?": "'full' | 'manual' | 'person'",
});

export type SimilarMediaScore = typeof similarMediaScoreSchema.infer;

export const batchTaggingRequestSchema = type({
	"force?": "boolean",
	"batchSize?": "number",
	"mediaSourceId?": "string",
});

export const napiBBoxSchema = type({
	x1: "number",
	y1: "number",
	x2: "number",
	y2: "number",
});

export type NapiBBox = typeof napiBBoxSchema.infer;

/** Detected character crop, its bounding box, score and encoded image. */
export const characterCropSchema = type({
	"regionId?": "string.uuid",
	index: "number",
	bbox: napiBBoxSchema,
	label: "string",
	score: "number",
	imageBase64: "string",
	width: "number",
	height: "number",
	"format?": "'webp' | 'png'",
});

export type CharacterCrop = typeof characterCropSchema.infer;

/** Requests character crops for a media item; transparent output defaults to false. */
export const detectAndCropRequestSchema = type({
	mediaId: "string.uuid",
	transparent: "boolean = false",
});

export const detectAndCropResponseSchema = type({
	detections: characterCropSchema.array(),
});

export type DetectAndCropResponse = typeof detectAndCropResponseSchema.infer;

export const startBatchTaggingResponseSchema = type({
	success: "boolean",
	message: "string",
	jobId: "string.uuid",
});

export type StartBatchTaggingResponse =
	typeof startBatchTaggingResponseSchema.infer;

export const batchTargetCountResponseSchema = type({
	count: "0 <= number.integer <= 9007199254740991",
});

export type BatchTargetCountResponse =
	typeof batchTargetCountResponseSchema.infer;

/** Progress counters and options stored for a parent batch job. */
export const batchParentPayloadSchema = type({
	total: "0 <= number.integer <= 9007199254740991",
	processed: "0 <= number.integer <= 9007199254740991",
	failed: "0 <= number.integer <= 9007199254740991",
	"mediaSourceId?": "string",
	"force?": "boolean",
});

export type BatchParentPayload = typeof batchParentPayloadSchema.infer;
