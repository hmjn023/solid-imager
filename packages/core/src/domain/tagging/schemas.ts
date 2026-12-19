import { z } from "zod";
import {
	similarityModelSchema,
	similarityScopeSchema,
} from "../search/embedding";

/** AI service availability, connection mode, latency and check time. */
export const aiHealthResponseSchema = z.object({
	status: z.enum(["available", "unavailable"]),
	mode: z.enum(["local", "remote"]),
	latencyMs: z.number().int().nonnegative().nullable(),
	message: z.string().nullable(),
	checkedAt: z.coerce.date(),
});
export type AiHealthResponse = z.infer<typeof aiHealthResponseSchema>;

/** Model scores grouped by general, rating and tag categories. */
export const oppaiOracleResponseSchema = z.object({
	general: z.record(z.string(), z.number()),
	rating: z.record(z.string(), z.number()),
	tag: z.record(z.string(), z.number()),
});

export type OppaiOracleResponse = z.infer<typeof oppaiOracleResponseSchema>;

/** Predicted tag scores, attributes, IP names and their tag mappings. */
export const taggingResponseSchema = z.object({
	general: z.record(z.string(), z.number()),
	character: z.record(z.string(), z.number()),
	/** Maps each detected tag name to its model-provided category. */
	attributes: z.record(z.string(), z.string()).default({}),
	ips: z.array(z.string()),
	ips_mapping: z.record(z.string(), z.array(z.string())),
});

export type TaggingResponse = z.infer<typeof taggingResponseSchema>;

/** CCIP feature vector extracted from an image. */
export const ccipFeatureResponseSchema = z.object({
	feature: z.array(z.number()),
});

export type CcipFeatureResponse = z.infer<typeof ccipFeatureResponseSchema>;

/** Difference calculated between two CCIP features. */
export const ccipDifferenceResponseSchema = z.object({
	difference: z.number(),
});

export type CcipDifferenceResponse = z.infer<
	typeof ccipDifferenceResponseSchema
>;

// Request schemas for API
export const tagImageRequestSchema = z.object({
	mediaSourceId: z.string().optional(),
	mediaId: z.string().optional(),
});

export const ccipFeatureRequestSchema = z.object({
	mediaSourceId: z.string().optional(),
	mediaId: z.string().optional(),
});

export const ccipDifferenceRequestSchema = z.object({
	feature1: z.array(z.number()),
	feature2: z.array(z.number()),
});

/** A 768-dimensional feature and candidate vectors to compare against it. */
export const ccipDistancesRequestSchema = z.object({
	feature: z.array(z.number()).length(768),
	candidates: z.array(z.array(z.number()).length(768)),
});

/** Distances corresponding to the request candidates. */
export const ccipDistancesResponseSchema = z.object({
	distances: z.array(z.number()),
});

/** Extraction status and optional job, model, timestamp or failure details. */
export const ccipVectorStatusSchema = z.object({
	status: z.enum(["missing", "processing", "ready", "stale", "failed"]),
	jobId: z.uuid().optional(),
	model: z.string().optional(),
	extractedAt: z.coerce.date().optional(),
	error: z.string().optional(),
});

export type CcipVectorStatus = z.infer<typeof ccipVectorStatusSchema>;

/** Requests extraction for one media item; force defaults to false. */
export const ccipExtractionRequestSchema = z.object({
	mediaSourceId: z.uuid(),
	mediaId: z.uuid(),
	force: z.boolean().default(false),
});

/** Requests extraction across sources or within an optional source. */
export const batchCcipExtractionRequestSchema = z.object({
	force: z.boolean().default(false),
	mediaSourceId: z.uuid().optional(),
});

export const startCcipExtractionResponseSchema = z.object({
	success: z.boolean(),
	message: z.string(),
	jobId: z.uuid(),
});

export const mediaCcipResponseSchema =
	startCcipExtractionResponseSchema.partial({ jobId: true });
export type MediaCcipResponse = z.infer<typeof mediaCcipResponseSchema>;
export type StartCcipExtractionResponse = z.infer<
	typeof startCcipExtractionResponseSchema
>;

/**
 * Similarity search options. The model defaults to CCIP, `topK` to 1000,
 * `limit` to 20 (maximum 200), and `offset` to zero.
 */
export const similarMediaRequestSchema = z
	.object({
		model: similarityModelSchema.default("ccip"),
		scope: similarityScopeSchema.optional(),
		anchorMediaId: z.uuid().optional(),
		anchorRegionId: z.uuid().optional(),
		mediaSourceId: z.uuid().optional(),
		topK: z.number().int().min(1).default(1000),
		limit: z.number().int().min(1).max(200).default(20),
		offset: z.number().int().nonnegative().default(0),
	})
	.refine((input) => Boolean(input.anchorMediaId || input.anchorRegionId), {
		error: "Either anchorMediaId or anchorRegionId is required",
	});

/** Cosine distance and optional region match details for a media item in similarity search results. */
export const similarMediaScoreSchema = z.object({
	mediaId: z.uuid(),
	cosineDistance: z.number(),
	matchedRegionId: z.uuid().nullable().optional(),
	matchedKind: z.enum(["full", "manual", "person"]).optional(),
});

export type SimilarMediaScore = z.infer<typeof similarMediaScoreSchema>;

export const batchTaggingRequestSchema = z.object({
	force: z.boolean().optional(),
	batchSize: z.number().optional(),
	mediaSourceId: z.string().optional(),
});

export const napiBBoxSchema = z.object({
	x1: z.number(),
	y1: z.number(),
	x2: z.number(),
	y2: z.number(),
});

export type NapiBBox = z.infer<typeof napiBBoxSchema>;

/** Detected character crop, its bounding box, score and encoded image. */
export const characterCropSchema = z.object({
	regionId: z.uuid().optional(),
	index: z.number(),
	bbox: napiBBoxSchema,
	label: z.string(),
	score: z.number(),
	imageBase64: z.string(),
	width: z.number(),
	height: z.number(),
	format: z.enum(["webp", "png"]).optional(),
});

export type CharacterCrop = z.infer<typeof characterCropSchema>;

/** Requests character crops for a media item; transparent output defaults to false. */
export const detectAndCropRequestSchema = z.object({
	mediaId: z.uuid(),
	transparent: z.boolean().optional().default(false),
});

export const detectAndCropResponseSchema = z.object({
	detections: z.array(characterCropSchema),
});

export type DetectAndCropResponse = z.infer<typeof detectAndCropResponseSchema>;

export const startBatchTaggingResponseSchema = z.object({
	success: z.boolean(),
	message: z.string(),
	jobId: z.uuid(),
});

export type StartBatchTaggingResponse = z.infer<
	typeof startBatchTaggingResponseSchema
>;

export const batchTargetCountResponseSchema = z.object({
	count: z.number().int().nonnegative(),
});

export type BatchTargetCountResponse = z.infer<
	typeof batchTargetCountResponseSchema
>;

/** Progress counters and options stored for a parent batch job. */
export const batchParentPayloadSchema = z.object({
	total: z.number().int().nonnegative(),
	processed: z.number().int().nonnegative(),
	failed: z.number().int().nonnegative(),
	mediaSourceId: z.string().optional(),
	force: z.boolean().optional(),
});

export type BatchParentPayload = z.infer<typeof batchParentPayloadSchema>;
