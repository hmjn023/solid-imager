import "../../ark.config";
import { type } from "arktype";
import { httpUrlSchema } from "../shared/primitives";
import { mediaSourceIdSchema, mediaSourceInfoSchema } from "../sources/schemas";
import { semanticSearchRequestSchema } from "../search/embedding";
import { similarMediaRequestSchema } from "../tagging/schemas";
import {
	mediaGenerationInfoSchema,
	mediaLocationSchema,
	mediaSafeSchema,
	tagSchema,
} from "./schemas";

const localPathSchema = type.string.atLeastLength(1, "Path is required");

const generationSummary = mediaGenerationInfoSchema
	.pick(
		"aiGenerated",
		"prompt",
		"negativePrompt",
		"modelName",
		"seed",
		"cfgScale",
		"steps",
	)
	.or("null");

const namedItem = tagSchema.pick("id", "name");
const sourceSummarySchema = mediaSourceInfoSchema
	.pick("name", "type")
	.merge({ id: mediaSourceIdSchema });
const deliveryUrlSchema = httpUrlSchema;
const searchMediaItemSchema = mediaSafeSchema
	.pick("id", "mediaSourceId", "fileName", "mediaType", "width", "height")
	.merge({ thumbnailUrl: deliveryUrlSchema });
const rankedMediaSearchSchema = type({
	total: "number",
	media: searchMediaItemSchema.merge({ cosineDistance: "number" }).array(),
});

export const mediaToolInputs = {
	list_sources: type({
		"+": "reject",
		"path?": localPathSchema,
		limit: "1 <= number.integer <= 100 = 20",
		offset: "0 <= number.integer <= 9007199254740991 = 0",
	}),
	create_local_source: type({
		"+": "reject",
		name: type("string.trim").to("string >= 1"),
		path: localPathSchema,
		description: "string | null = null",
	}),
	search_media: type({
		"+": "reject",
		"sourceId?": "string.uuid",
		query: type("string.trim").to("string <= 500").default(""),
		// MCP discovery serializes this schema. Apply the array default in
		// both handlers because a factory cannot be exported as JSON Schema.
		"tags?": type("string.trim").to("string >= 1").array().atMostLength(20),
		limit: "1 <= number.integer <= 100 = 20",
		offset: "0 <= number.integer <= 9007199254740991 = 0",
	}),
	search_similar_media: similarMediaRequestSchema,
	search_semantic_media: semanticSearchRequestSchema,
	get_media_details: mediaLocationSchema.merge({ "+": "reject" }),
	find_tags: type({
		"+": "reject",
		query: type("string.trim").to("string <= 500").default(""),
		limit: "1 <= number.integer <= 100 = 20",
		offset: "0 <= number.integer <= 9007199254740991 = 0",
	}),
	edit_media_tags: mediaLocationSchema.merge({
		"+": "reject",
		action: "'add' | 'remove'",
		tagIds: "1 <= string.uuid[] <= 100",
	}),
};

export const mediaToolOutputs = {
	list_sources: type({
		sources: sourceSummarySchema
			.merge({ "directory?": localPathSchema })
			.array(),
		total: "0 <= number.integer <= 9007199254740991",
		nextOffset: "0 <= number.integer <= 9007199254740991 | null",
	}),
	create_local_source: type({
		source: sourceSummarySchema.merge({ type: "'local'" }),
		scan: "'scheduled'",
	}),
	search_media: type({
		total: "number",
		media: searchMediaItemSchema.array(),
	}),
	search_similar_media: rankedMediaSearchSchema,
	search_semantic_media: rankedMediaSearchSchema,
	get_media_details: mediaSafeSchema.merge({
		thumbnailUrl: deliveryUrlSchema,
		contentUrl: deliveryUrlSchema,
		generationInfo: generationSummary,
		tags: tagSchema.pick("id", "name", "type").array(),
		authors: namedItem.array(),
		characters: namedItem.array(),
		ips: namedItem.array(),
	}),
	find_tags: type({ total: "number", tags: namedItem.array() }),
	edit_media_tags: type({ success: "boolean" }),
};
