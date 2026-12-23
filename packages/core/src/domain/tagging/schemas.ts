import * as ark from "../../validation";
import {
	similarityModelSchema,
	similarityScopeSchema,
} from "../search/embedding";

/** AI service availability, connection mode, latency and check time. */
export const aiHealthResponseSchema = ark.object({
	status: ark.enum(["available", "unavailable"]),
	mode: ark.enum(["local", "remote"]),
	latencyMs: ark.number().int().nonnegative().nullable(),
	message: ark.string().nullable(),
	checkedAt: ark.coerce.date(),
});
export type AiHealthResponse = ark.Output<typeof aiHealthResponseSchema>;

/** Model scores grouped by general, rating and tag categories. */
export const oppaiOracleResponseSchema = ark.object({
	general: ark.record(ark.string(), ark.number()),
	rating: ark.record(ark.string(), ark.number()),
	tag: ark.record(ark.string(), ark.number()),
});

export type OppaiOracleResponse = ark.Output<typeof oppaiOracleResponseSchema>;

/** Predicted tag scores, attributes, IP names and their tag mappings. */
export const taggingResponseSchema = ark.object({
	general: ark.record(ark.string(), ark.number()),
	character: ark.record(ark.string(), ark.number()),
	/** Maps each detected tag name to its model-provided category. */
	attributes: ark.record(ark.string(), ark.string()).default({}),
	ips: ark.array(ark.string()),
	ips_mapping: ark.record(ark.string(), ark.array(ark.string())),
});

export type TaggingResponse = ark.Output<typeof taggingResponseSchema>;

/** CCIP feature vector extracted from an image. */
export const ccipFeatureResponseSchema = ark.object({
	feature: ark.array(ark.number()),
});

export type CcipFeatureResponse = ark.Output<typeof ccipFeatureResponseSchema>;

/** Difference calculated between two CCIP features. */
export const ccipDifferenceResponseSchema = ark.object({
	difference: ark.number(),
});

export type CcipDifferenceResponse = ark.Output<
	typeof ccipDifferenceResponseSchema
>;

// Request schemas for API
export const tagImageRequestSchema = ark.object({
	mediaSourceId: ark.string().optional(),
	mediaId: ark.string().optional(),
});

export const ccipFeatureRequestSchema = ark.object({
	mediaSourceId: ark.string().optional(),
	mediaId: ark.string().optional(),
});

export const ccipDifferenceRequestSchema = ark.object({
	feature1: ark.array(ark.number()),
	feature2: ark.array(ark.number()),
});

/** A 768-dimensional feature and candidate vectors to compare against it. */
export const ccipDistancesRequestSchema = ark.object({
	feature: ark.array(ark.number()).length(768),
	candidates: ark.array(ark.array(ark.number()).length(768)),
});

/** Distances corresponding to the request candidates. */
export const ccipDistancesResponseSchema = ark.object({
	distances: ark.array(ark.number()),
});

/** Extraction status and optional job, model, timestamp or failure details. */
export const ccipVectorStatusSchema = ark.object({
	status: ark.enum(["missing", "processing", "ready", "stale", "failed"]),
	jobId: ark.uuid().optional(),
	model: ark.string().optional(),
	extractedAt: ark.coerce.date().optional(),
	error: ark.string().optional(),
});

export type CcipVectorStatus = ark.Output<typeof ccipVectorStatusSchema>;

/** Requests extraction for one media item; force defaults to false. */
export const ccipExtractionRequestSchema = ark.object({
	mediaSourceId: ark.uuid(),
	mediaId: ark.uuid(),
	force: ark.boolean().default(false),
});

/** Requests extraction across sources or within an optional source. */
export const batchCcipExtractionRequestSchema = ark.object({
	force: ark.boolean().default(false),
	mediaSourceId: ark.uuid().optional(),
});

export const startCcipExtractionResponseSchema = ark.object({
	success: ark.boolean(),
	message: ark.string(),
	jobId: ark.uuid(),
});

export const mediaCcipResponseSchema =
	startCcipExtractionResponseSchema.partial({ jobId: true });
export type MediaCcipResponse = ark.Output<typeof mediaCcipResponseSchema>;
export type StartCcipExtractionResponse = ark.Output<
	typeof startCcipExtractionResponseSchema
>;

/**
 * Similarity search options. The model defaults to CCIP, `topK` to 1000,
 * `limit` to 20 (maximum 200), and `offset` to zero.
 */
export const similarMediaRequestSchema = ark
	.object({
		model: similarityModelSchema.default("ccip"),
		scope: similarityScopeSchema.optional(),
		anchorMediaId: ark.uuid().optional(),
		anchorRegionId: ark.uuid().optional(),
		mediaSourceId: ark.uuid().optional(),
		topK: ark.number().int().min(1).default(1000),
		limit: ark.number().int().min(1).max(200).default(20),
		offset: ark.number().int().nonnegative().default(0),
	})
	.refine((input) => Boolean(input.anchorMediaId || input.anchorRegionId), {
		error: "Either anchorMediaId or anchorRegionId is required",
	});

/** Cosine distance and optional region match details for a media item in similarity search results. */
export const similarMediaScoreSchema = ark.object({
	mediaId: ark.uuid(),
	cosineDistance: ark.number(),
	matchedRegionId: ark.uuid().nullable().optional(),
	matchedKind: ark.enum(["full", "manual", "person"]).optional(),
});

export type SimilarMediaScore = ark.Output<typeof similarMediaScoreSchema>;

export const batchTaggingRequestSchema = ark.object({
	force: ark.boolean().optional(),
	batchSize: ark.number().optional(),
	mediaSourceId: ark.string().optional(),
});

export const napiBBoxSchema = ark.object({
	x1: ark.number(),
	y1: ark.number(),
	x2: ark.number(),
	y2: ark.number(),
});

export type NapiBBox = ark.Output<typeof napiBBoxSchema>;

/** Detected character crop, its bounding box, score and encoded image. */
export const characterCropSchema = ark.object({
	regionId: ark.uuid().optional(),
	index: ark.number(),
	bbox: napiBBoxSchema,
	label: ark.string(),
	score: ark.number(),
	imageBase64: ark.string(),
	width: ark.number(),
	height: ark.number(),
	format: ark.enum(["webp", "png"]).optional(),
});

export type CharacterCrop = ark.Output<typeof characterCropSchema>;

/** Requests character crops for a media item; transparent output defaults to false. */
export const detectAndCropRequestSchema = ark.object({
	mediaId: ark.uuid(),
	transparent: ark.boolean().optional().default(false),
});

export const detectAndCropResponseSchema = ark.object({
	detections: ark.array(characterCropSchema),
});

export type DetectAndCropResponse = ark.Output<
	typeof detectAndCropResponseSchema
>;

export const startBatchTaggingResponseSchema = ark.object({
	success: ark.boolean(),
	message: ark.string(),
	jobId: ark.uuid(),
});

export type StartBatchTaggingResponse = ark.Output<
	typeof startBatchTaggingResponseSchema
>;

export const batchTargetCountResponseSchema = ark.object({
	count: ark.number().int().nonnegative(),
});

export type BatchTargetCountResponse = ark.Output<
	typeof batchTargetCountResponseSchema
>;

/** Progress counters and options stored for a parent batch job. */
export const batchParentPayloadSchema = ark.object({
	total: ark.number().int().nonnegative(),
	processed: ark.number().int().nonnegative(),
	failed: ark.number().int().nonnegative(),
	mediaSourceId: ark.string().optional(),
	force: ark.boolean().optional(),
});

export type BatchParentPayload = ark.Output<typeof batchParentPayloadSchema>;
