import * as ark from "../../validation";
import { authorAccountInputSchema } from "../authors/schemas";
import {
	similarityModelSchema,
	similarityScopeSchema,
} from "../search/embedding";
export const regionKinds = [
	"tag",
	"character",
	"ip",
	"category",
	"project",
	"collection",
] as const;
// Pass a copy so @ark/aot can statically evaluate regionKinds in region-output.ts.
export const regionKindSchema = ark.enum([...regionKinds]);
export const regionStateSchema = ark.enum([
	"candidate",
	"registered",
	"excluded",
]);
export const regionBoxSchema = ark
	.object({
		x: ark.number().min(0),
		y: ark.number().min(0),
		width: ark.number().positive(),
		height: ark.number().positive(),
	})
	.refine((b) => b.x + b.width <= 1.0000001 && b.y + b.height <= 1.0000001);
export const regionTargetSchema = ark.object({
	kind: regionKindSchema,
	id: ark.uuid(),
	name: ark.string(),
});
export const regionMetaSchema = ark.object({
	label: ark.string().max(256),
	description: ark.string().max(10000),
	favorite: ark.boolean(),
	rating: ark.int().min(0).max(5),
});
export const regionSchema = regionMetaSchema.extend({
	id: ark.uuid(),
	mediaId: ark.uuid(),
	revision: ark.int().positive(),
	state: regionStateSchema,
	kind: ark.enum(["person", "manual"]),
	box: regionBoxSchema,
	stale: ark.boolean(),
	sourceWidth: ark.int(),
	sourceHeight: ark.int(),
	score: ark.number().nullable(),
	detector: ark.string().nullable(),
	detectorVersion: ark.string().nullable(),
	manualReason: ark.string().nullable(),
	viewedAt: ark.string().nullable(),
	links: ark.array(
		regionTargetSchema.extend({
			origin: ark.enum(["ai", "manual"]),
			confidence: ark.number().nullable(),
		}),
	),
});
export const regionRefSchema = ark.object({
	mediaId: ark.uuid(),
	id: ark.uuid(),
	revision: ark.int().positive(),
});
export const regionExtractionSchema = ark.object({
	ccip: ark.boolean(),
	gemma2: ark.boolean(),
	pixai: ark.boolean(),
});
export type RegionExtraction = ark.Output<typeof regionExtractionSchema>;
export const queueRegionsSchema = ark.object({
	targets: ark.array(regionRefSchema).min(1).max(200),
	register: ark.boolean().optional(),
	extraction: regionExtractionSchema.optional(),
});
export type QueueRegions = ark.Output<typeof queueRegionsSchema>;
export const regionJobSchema = regionRefSchema.extend({
	// Legacy jobs only have the optimistic revision and must match it exactly.
	cropKey: ark.string().optional(),
	extraction: regionExtractionSchema
		.refine((value) => value.ccip || value.gemma2 || value.pixai)
		.optional(),
});
export type RegionJob = ark.Output<typeof regionJobSchema>;

export const regionChangeSchema = ark.discriminatedUnion("action", [
	ark.object({
		action: ark.literal("add"),
		mediaId: ark.uuid(),
		box: regionBoxSchema,
		reason: ark.string().min(1).max(256),
	}),
	regionRefSchema.extend({
		action: ark.literal("edit"),
		box: regionBoxSchema,
		reason: ark.string().min(1).max(256),
	}),
	regionRefSchema.extend({
		action: ark.literal("state"),
		state: regionStateSchema,
	}),
	regionRefSchema.extend({
		action: ark.literal("metadata"),
		metadata: regionMetaSchema,
	}),
	regionRefSchema.extend({
		action: ark.literal("link"),
		kind: regionKindSchema,
		targetId: ark.uuid(),
		remove: ark.boolean(),
	}),
	regionRefSchema.extend({
		action: ark.literal("tags"),
		expected: ark.array(ark.object({ id: ark.uuid(), name: ark.string() })),
		entries: ark.array(
			ark.object({
				name: ark.string().trim().min(1),
				fromDictionary: ark.boolean(),
			}),
		),
	}),
	regionRefSchema.extend({ action: ark.literal("promote") }),
	regionRefSchema.extend({ action: ark.literal("view") }),
	regionRefSchema.extend({ action: ark.literal("delete") }),
	regionRefSchema.extend({ action: ark.literal("tag") }),
]);
export const regionSearchSchema = ark.object({
	targets: ark.array(regionTargetSchema.omit({ name: true })).max(20),
	sameRegion: ark.boolean(),
	groupByMedia: ark.boolean().optional(),
	limit: ark.int().min(1).max(25).optional(),
	offset: ark.int().min(0),
	favorite: ark.boolean(),
	rating: ark.int().min(0).max(5),
});
export type MediaRegion = ark.Output<typeof regionSchema>;
export type RegionRef = ark.Output<typeof regionRefSchema>;
export type RegionChange = ark.Output<typeof regionChangeSchema>;
export type RegionTarget = ark.Output<typeof regionTargetSchema>;
export type RegionSearch = ark.Output<typeof regionSearchSchema>;

// Legacy region authors remain round-trippable, but authors are managed on media only.
export const archivedRegionKinds = [...regionKinds, "author"] as const;

// Keep rejected predictions and the detector's original box across manual edits.
export const archivedRegionSchema = regionSchema
	.omit({ mediaId: true, stale: true, links: true })
	.extend({
		originalBox: regionBoxSchema.nullable(),
		originalDigest: ark
			.string()
			.regex(/^[0-9a-f]{64}$/)
			.nullable(),
		links: ark.array(
			regionTargetSchema.extend({
				kind: ark.enum(archivedRegionKinds),
				// Absent in legacy archives. Never serialize user credentials.
				collection: ark
					.object({ userId: ark.uuid(), description: ark.string().nullable() })
					.optional(),
				accounts: ark.array(authorAccountInputSchema).max(100).optional(),
				origin: ark.enum(["ai", "manual", "rejected"]),
				confidence: ark.number().nullable(),
			}),
		),
	});
export type ArchivedRegion = ark.Output<typeof archivedRegionSchema>;

export const similarRegionsPolicyVersionSchema = ark.enum([
	"crop-ccip-v1",
	"media-ccip-v1",
	"all-ccip-v1",
	"crop-gemma2-v1",
	"media-gemma2-v1",
	"all-gemma2-v1",
]);

export const regionSimilarityStatusSchema = ark.discriminatedUnion("status", [
	ark.object({ status: ark.literal("ready"), model: similarityModelSchema }),
	ark.object({ status: ark.enum(["pending", "missing", "failed"]) }),
]);
export type RegionSimilarityStatus = ark.Output<
	typeof regionSimilarityStatusSchema
>;

export const similarRegionsInputSchema = regionRefSchema.extend({
	topK: ark.int().min(1).max(48),
	model: similarityModelSchema.optional(),
	scope: similarityScopeSchema.optional(),
	allSources: ark.boolean().optional(),
});
export const similarRegionsResultSchema = ark.object({
	status: ark.enum(["ready", "unavailable"]),
	scope: similarityScopeSchema,
	model: similarityModelSchema,
	policy: ark
		.object({
			version: similarRegionsPolicyVersionSchema,
			model: ark.string(),
			embeddingVersion: ark.int(),
			modelRevision: ark.string(),
			rendererVersion: ark.int(),
			transparent: ark.literal(false),
			metric: ark.literal("cosine"),
		})
		.nullable(),
	matches: ark.array(
		regionRefSchema.extend({
			mediaSourceId: ark.uuid(),
			mediaType: ark.enum(["image", "video"]).optional(),
			kind: ark.enum(["full", "manual", "person"]),
			box: regionBoxSchema.nullable(),
			label: ark.string(),
			cosineDistance: ark.number(),
		}),
	),
});
export type SimilarRegionsInput = ark.Output<typeof similarRegionsInputSchema>;
export type SimilarRegionsResult = ark.Output<
	typeof similarRegionsResultSchema
>;
