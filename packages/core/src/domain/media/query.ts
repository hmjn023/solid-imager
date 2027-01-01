import "../../ark.config";
import { type } from "arktype";
import { authorSchema } from "../authors/schemas";
import { searchGroupSchema } from "../search/criteria";
import { uuidSchema } from "../shared/primitives";
import {
	characterSchema,
	ipSchema,
	mediaActivitySchema,
	mediaGenerationInfoSchema,
	mediaLocationSchema,
	mediaSchema,
	mediaUrlSchema,
	tagSchema,
} from "./schemas";

const nonNegIntSchema = type("0 <= number.integer <= 9007199254740991");

// ============================================================================
// #1054: Media Search Result Aggregation
// ============================================================================

export const MEDIA_AGGREGATE_DEFAULT_LIMIT = 50;
export const MEDIA_AGGREGATE_MAX_LIMIT = 200;

export const mediaAggregateFacetNameSchema = type(
	"'tags' | 'characters' | 'ips'",
);
export type MediaAggregateFacetName =
	typeof mediaAggregateFacetNameSchema.infer;

export const mediaAggregateTagTypeSchema = type("'positive' | 'negative'");
export type MediaAggregateTagType = typeof mediaAggregateTagTypeSchema.infer;

/**
 * Aggregation request over the media set matched by `sourceId` and `condition`
 * (independent of search pagination). Facet counts aggregate media-level links
 * (`media_tags`, `media_characters`, `media_ips`).
 */
export const mediaAggregateRequestSchema = type({
	"sourceId?": uuidSchema.or("null"),
	"condition?": searchGroupSchema,
	"include?": mediaAggregateFacetNameSchema.array(),
	"tagTypes?": mediaAggregateTagTypeSchema.array(),
	"sources?": "string[]",
	limit: `1 <= number.integer <= ${MEDIA_AGGREGATE_MAX_LIMIT} = ${MEDIA_AGGREGATE_DEFAULT_LIMIT}`,
});
export type MediaAggregateRequest = typeof mediaAggregateRequestSchema.infer;
export type MediaAggregateRequestInput =
	typeof mediaAggregateRequestSchema.inferIn;

export const mediaAggregateSourceCountSchema = type({
	source: "string",
	mediaCount: nonNegIntSchema,
	linkCount: nonNegIntSchema,
});
export type MediaAggregateSourceCount =
	typeof mediaAggregateSourceCountSchema.infer;

export const mediaAggregateTagTypeCountSchema = type({
	type: mediaAggregateTagTypeSchema,
	mediaCount: nonNegIntSchema,
	linkCount: nonNegIntSchema,
});
export type MediaAggregateTagTypeCount =
	typeof mediaAggregateTagTypeCountSchema.infer;

export const mediaAggregateItemSchema = type({
	id: uuidSchema,
	name: "string",
	mediaCount: nonNegIntSchema,
	linkCount: nonNegIntSchema,
	bySource: mediaAggregateSourceCountSchema.array(),
});
export type MediaAggregateItem = typeof mediaAggregateItemSchema.infer;

export const mediaAggregateTagItemSchema = mediaAggregateItemSchema.merge({
	byType: mediaAggregateTagTypeCountSchema.array(),
});
export type MediaAggregateTagItem = typeof mediaAggregateTagItemSchema.infer;

export const mediaAggregateFacetSchema = type({
	unassignedMediaCount: nonNegIntSchema,
	totalDistinct: nonNegIntSchema,
	totalLinks: nonNegIntSchema,
	truncated: "boolean",
	bySource: mediaAggregateSourceCountSchema.array(),
	items: mediaAggregateItemSchema.array(),
});
export type MediaAggregateFacet = typeof mediaAggregateFacetSchema.infer;

export const mediaAggregateTagFacetSchema = type({
	unassignedMediaCount: nonNegIntSchema,
	totalDistinct: nonNegIntSchema,
	totalLinks: nonNegIntSchema,
	truncated: "boolean",
	bySource: mediaAggregateSourceCountSchema.array(),
	items: mediaAggregateTagItemSchema.array(),
});
export type MediaAggregateTagFacet = typeof mediaAggregateTagFacetSchema.infer;

/** Aggregated counts over the matched media set and requested facets. */
export const mediaAggregateResponseSchema = type({
	totalMedia: nonNegIntSchema,
	"tags?": mediaAggregateTagFacetSchema,
	"characters?": mediaAggregateFacetSchema,
	"ips?": mediaAggregateFacetSchema,
});
export type MediaAggregateResponse = typeof mediaAggregateResponseSchema.infer;

// ============================================================================
// #1055: Batch Media Details
// ============================================================================

export const BATCH_MEDIA_DETAILS_MAX_ITEMS = 100;

export const batchMediaDetailsSectionSchema = type(
	"'activity' | 'tags' | 'characters' | 'ips' | 'authors' | 'urls' | 'generationSummary' | 'generationInfo'",
);
export type BatchMediaDetailsSection =
	typeof batchMediaDetailsSectionSchema.infer;

export const DEFAULT_BATCH_MEDIA_DETAILS_SECTIONS: readonly BatchMediaDetailsSection[] =
	[
		"activity",
		"tags",
		"characters",
		"ips",
		"authors",
		"urls",
		"generationSummary",
	];

/** Lightweight generation info without heavy `workflow` and `metadata` JSONB blobs. */
export const mediaGenerationSummarySchema = mediaGenerationInfoSchema.omit(
	"workflow",
	"metadata",
);
export type MediaGenerationSummary = typeof mediaGenerationSummarySchema.infer;

/**
 * Batch media details request. Each item identifies `(sourceId, mediaId)`.
 * Heavy `workflow` and `metadata` fields are excluded unless `generationInfo`
 * is explicitly listed in `include`.
 */
export const batchMediaDetailsRequestSchema = type({
	items: mediaLocationSchema
		.array()
		.atMostLength(
			BATCH_MEDIA_DETAILS_MAX_ITEMS,
			`At most ${BATCH_MEDIA_DETAILS_MAX_ITEMS} items are allowed per batch`,
		),
	"include?": batchMediaDetailsSectionSchema.array(),
});
export type BatchMediaDetailsRequest =
	typeof batchMediaDetailsRequestSchema.infer;
export type BatchMediaDetailsRequestInput =
	typeof batchMediaDetailsRequestSchema.inferIn;

export const batchMediaDetailsItemSchema = mediaSchema.merge({
	"activity?": mediaActivitySchema,
	"tags?": tagSchema.array(),
	"characters?": characterSchema.array(),
	"ips?": ipSchema.array(),
	"authors?": authorSchema.array(),
	"urls?": mediaUrlSchema.array(),
	"generationSummary?": mediaGenerationSummarySchema.or("null"),
	"generationInfo?": mediaGenerationInfoSchema.or("null"),
});
export type BatchMediaDetailsItem = typeof batchMediaDetailsItemSchema.infer;

export const batchMediaDetailsResultSchema = type({
	sourceId: uuidSchema,
	mediaId: uuidSchema,
	status: "'found'",
	media: batchMediaDetailsItemSchema,
}).or({
	sourceId: uuidSchema,
	mediaId: uuidSchema,
	status: "'not_found' | 'source_mismatch'",
});
export type BatchMediaDetailsResult =
	typeof batchMediaDetailsResultSchema.infer;

/** 1-to-1 batch media details response preserving input order. */
export const batchMediaDetailsResponseSchema = type({
	results: batchMediaDetailsResultSchema.array(),
});
export type BatchMediaDetailsResponse =
	typeof batchMediaDetailsResponseSchema.infer;
