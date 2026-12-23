import { z } from "zod";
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
export const regionKindSchema = z.enum([...regionKinds]);
export const regionStateSchema = z.enum([
	"candidate",
	"registered",
	"excluded",
]);
export const regionBoxSchema = z
	.object({
		x: z.number().min(0),
		y: z.number().min(0),
		width: z.number().positive(),
		height: z.number().positive(),
	})
	.refine((b) => b.x + b.width <= 1.0000001 && b.y + b.height <= 1.0000001);
export const regionTargetSchema = z.object({
	kind: regionKindSchema,
	id: z.uuid(),
	name: z.string(),
});
export const regionMetaSchema = z.object({
	label: z.string().max(256),
	description: z.string().max(10000),
	favorite: z.boolean(),
	rating: z.int().min(0).max(5),
});
export const regionSchema = regionMetaSchema.extend({
	id: z.uuid(),
	mediaId: z.uuid(),
	revision: z.int().positive(),
	state: regionStateSchema,
	kind: z.enum(["person", "manual"]),
	box: regionBoxSchema,
	stale: z.boolean(),
	sourceWidth: z.int(),
	sourceHeight: z.int(),
	score: z.number().nullable(),
	detector: z.string().nullable(),
	detectorVersion: z.string().nullable(),
	manualReason: z.string().nullable(),
	viewedAt: z.string().nullable(),
	links: z.array(
		regionTargetSchema.extend({
			origin: z.enum(["ai", "manual"]),
			confidence: z.number().nullable(),
		}),
	),
});
export const regionRefSchema = z.object({
	mediaId: z.uuid(),
	id: z.uuid(),
	revision: z.int().positive(),
});
export const regionExtractionSchema = z.object({
	ccip: z.boolean(),
	gemma2: z.boolean(),
	pixai: z.boolean(),
});
export type RegionExtraction = z.infer<typeof regionExtractionSchema>;
export const queueRegionsSchema = z.object({
	targets: z.array(regionRefSchema).min(1).max(200),
	register: z.boolean().optional(),
	extraction: regionExtractionSchema.optional(),
});
export type QueueRegions = z.infer<typeof queueRegionsSchema>;
export const regionJobSchema = regionRefSchema.extend({
	// Legacy jobs only have the optimistic revision and must match it exactly.
	cropKey: z.string().optional(),
	extraction: regionExtractionSchema
		.refine((value) => value.ccip || value.gemma2 || value.pixai)
		.optional(),
});
export type RegionJob = z.infer<typeof regionJobSchema>;

export const regionChangeSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("add"),
		mediaId: z.uuid(),
		box: regionBoxSchema,
		reason: z.string().min(1).max(256),
	}),
	regionRefSchema.extend({
		action: z.literal("edit"),
		box: regionBoxSchema,
		reason: z.string().min(1).max(256),
	}),
	regionRefSchema.extend({
		action: z.literal("state"),
		state: regionStateSchema,
	}),
	regionRefSchema.extend({
		action: z.literal("metadata"),
		metadata: regionMetaSchema,
	}),
	regionRefSchema.extend({
		action: z.literal("link"),
		kind: regionKindSchema,
		targetId: z.uuid(),
		remove: z.boolean(),
	}),
	regionRefSchema.extend({
		action: z.literal("tags"),
		expected: z.array(z.object({ id: z.uuid(), name: z.string() })),
		entries: z.array(
			z.object({ name: z.string().trim().min(1), fromDictionary: z.boolean() }),
		),
	}),
	regionRefSchema.extend({ action: z.literal("promote") }),
	regionRefSchema.extend({ action: z.literal("view") }),
	regionRefSchema.extend({ action: z.literal("delete") }),
	regionRefSchema.extend({ action: z.literal("tag") }),
]);
export const regionSearchSchema = z.object({
	targets: z.array(regionTargetSchema.omit({ name: true })).max(20),
	sameRegion: z.boolean(),
	groupByMedia: z.boolean().optional(),
	limit: z.int().min(1).max(25).optional(),
	offset: z.int().min(0),
	favorite: z.boolean(),
	rating: z.int().min(0).max(5),
});
export type MediaRegion = z.infer<typeof regionSchema>;
export type RegionRef = z.infer<typeof regionRefSchema>;
export type RegionChange = z.infer<typeof regionChangeSchema>;
export type RegionTarget = z.infer<typeof regionTargetSchema>;
export type RegionSearch = z.infer<typeof regionSearchSchema>;

// Legacy region authors remain round-trippable, but authors are managed on media only.
export const archivedRegionKinds = [...regionKinds, "author"] as const;

// Keep rejected predictions and the detector's original box across manual edits.
export const archivedRegionSchema = regionSchema
	.omit({ mediaId: true, stale: true, links: true })
	.extend({
		originalBox: regionBoxSchema.nullable(),
		originalDigest: z
			.string()
			.regex(/^[0-9a-f]{64}$/)
			.nullable(),
		links: z.array(
			regionTargetSchema.extend({
				kind: z.enum(archivedRegionKinds),
				// Absent in legacy archives. Never serialize user credentials.
				collection: z
					.object({ userId: z.uuid(), description: z.string().nullable() })
					.optional(),
				accounts: z.array(authorAccountInputSchema).max(100).optional(),
				origin: z.enum(["ai", "manual", "rejected"]),
				confidence: z.number().nullable(),
			}),
		),
	});
export type ArchivedRegion = z.infer<typeof archivedRegionSchema>;

export const similarRegionsPolicyVersionSchema = z.enum([
	"crop-ccip-v1",
	"media-ccip-v1",
	"all-ccip-v1",
	"crop-gemma2-v1",
	"media-gemma2-v1",
	"all-gemma2-v1",
]);

export const regionSimilarityStatusSchema = z.discriminatedUnion("status", [
	z.object({ status: z.literal("ready"), model: similarityModelSchema }),
	z.object({ status: z.enum(["pending", "missing", "failed"]) }),
]);
export type RegionSimilarityStatus = z.infer<
	typeof regionSimilarityStatusSchema
>;

export const similarRegionsInputSchema = regionRefSchema.extend({
	topK: z.int().min(1).max(48),
	model: similarityModelSchema.optional(),
	scope: similarityScopeSchema.optional(),
	allSources: z.boolean().optional(),
});
export const similarRegionsResultSchema = z.object({
	status: z.enum(["ready", "unavailable"]),
	scope: similarityScopeSchema,
	model: similarityModelSchema,
	policy: z
		.object({
			version: similarRegionsPolicyVersionSchema,
			model: z.string(),
			embeddingVersion: z.int(),
			modelRevision: z.string(),
			rendererVersion: z.int(),
			transparent: z.literal(false),
			metric: z.literal("cosine"),
		})
		.nullable(),
	matches: z.array(
		regionRefSchema.extend({
			mediaSourceId: z.uuid(),
			mediaType: z.enum(["image", "video"]).optional(),
			kind: z.enum(["full", "manual", "person"]),
			box: regionBoxSchema.nullable(),
			label: z.string(),
			cosineDistance: z.number(),
		}),
	),
});
export type SimilarRegionsInput = z.infer<typeof similarRegionsInputSchema>;
export type SimilarRegionsResult = z.infer<typeof similarRegionsResultSchema>;
