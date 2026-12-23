import * as ark from "../../validation";
import {
	localConnectionSchema,
	mediaSourceIdSchema,
	mediaSourceInfoSchema,
} from "../sources/schemas";
import { semanticSearchRequestSchema } from "../search/embedding";
import {
	similarMediaRequestSchema,
	similarMediaScoreSchema,
} from "../tagging/schemas";
import {
	mediaGenerationInfoSchema,
	mediaLocationSchema,
	mediaSafeSchema,
	tagSchema,
} from "./schemas";
const pagination = {
	limit: ark.int().min(1).max(100).default(20),
	offset: ark.int().nonnegative().default(0),
};
const generationSummary = mediaGenerationInfoSchema
	.pick({
		aiGenerated: true,
		prompt: true,
		negativePrompt: true,
		modelName: true,
		seed: true,
		cfgScale: true,
		steps: true,
	})
	.nullable();

const namedItem = tagSchema.pick({ id: true, name: true });
const sourceSummarySchema = mediaSourceInfoSchema
	.pick({ name: true, type: true })
	.extend({ id: mediaSourceIdSchema });
const deliveryUrlSchema = ark.url({ protocol: /^https?$/ });
const searchMediaItemSchema = mediaSafeSchema
	.pick({
		id: true,
		mediaSourceId: true,
		fileName: true,
		mediaType: true,
		width: true,
		height: true,
	})
	.extend({ thumbnailUrl: deliveryUrlSchema });
const rankedMediaSearchSchema = ark.object({
	total: ark.number(),
	media: ark.array(
		searchMediaItemSchema.extend({
			cosineDistance: similarMediaScoreSchema.shape.cosineDistance,
		}),
	),
});

export const mediaToolInputs = {
	list_sources: ark.strictObject({
		path: localConnectionSchema.shape.path.optional(),
		...pagination,
	}),
	create_local_source: ark.strictObject({
		name: mediaSourceInfoSchema.shape.name.trim().min(1),
		path: localConnectionSchema.shape.path,
		description: mediaSourceInfoSchema.shape.description.default(null),
	}),
	search_media: ark.strictObject({
		sourceId: ark.uuid().optional(),
		query: ark.string().trim().max(500).default(""),
		tags: ark.array(ark.string().trim().min(1)).max(20).default([]),
		...pagination,
	}),
	search_similar_media: similarMediaRequestSchema,
	search_semantic_media: semanticSearchRequestSchema,
	get_media_details: mediaLocationSchema.strict(),
	find_tags: ark.strictObject({
		query: ark.string().trim().max(500).default(""),
		...pagination,
	}),
	edit_media_tags: mediaLocationSchema.strict().extend({
		action: ark.enum(["add", "remove"]),
		tagIds: ark.array(ark.uuid()).min(1).max(100),
	}),
};

export const mediaToolOutputs = {
	list_sources: ark.object({
		sources: ark.array(
			sourceSummarySchema.extend({
				directory: localConnectionSchema.shape.path.optional(),
			}),
		),
		total: ark.int().nonnegative(),
		nextOffset: ark.int().nonnegative().nullable(),
	}),
	create_local_source: ark.object({
		source: sourceSummarySchema.extend({ type: ark.literal("local") }),
		scan: ark.literal("scheduled"),
	}),
	search_media: ark.object({
		total: ark.number(),
		media: ark.array(searchMediaItemSchema),
	}),
	search_similar_media: rankedMediaSearchSchema,
	search_semantic_media: rankedMediaSearchSchema,
	get_media_details: mediaSafeSchema.extend({
		thumbnailUrl: deliveryUrlSchema,
		contentUrl: deliveryUrlSchema,
		generationInfo: generationSummary,
		tags: ark.array(tagSchema.pick({ id: true, name: true, type: true })),
		authors: ark.array(namedItem),
		characters: ark.array(namedItem),
		ips: ark.array(namedItem),
	}),
	find_tags: ark.object({ total: ark.number(), tags: ark.array(namedItem) }),
	edit_media_tags: ark.object({ success: ark.boolean() }),
};
