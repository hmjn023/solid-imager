import "../../ark.config";
import { type } from "arktype";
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
export const regionKindSchema = type(
	"'tag' | 'character' | 'ip' | 'category' | 'project' | 'collection'",
);
export const regionStateSchema = type(
	"'candidate' | 'registered' | 'excluded'",
);
const regionBoxFields = {
	x: "number >= 0",
	y: "number >= 0",
	width: "number > 0",
	height: "number > 0",
} as const;
export const regionBoxSchema = type({
	"+": "ignore",
	...regionBoxFields,
})
	.narrow(
		(b, ctx) =>
			(b.x + b.width <= 1.0000001 && b.y + b.height <= 1.0000001) ||
			ctx.reject({
				message: "Region box must stay within normalized image bounds",
			}),
	)
	.to(type(regionBoxFields));
export const regionTargetSchema = type({
	kind: regionKindSchema,
	id: "string.uuid",
	name: "string",
});
export const regionMetaSchema = type({
	label: "string <= 256",
	description: "string <= 10000",
	favorite: "boolean",
	rating: "0 <= number.integer <= 5",
});
const regionLinkSchema = regionTargetSchema.merge({
	origin: "'ai' | 'manual'",
	confidence: "number | null",
});
export const regionSchema = regionMetaSchema.merge({
	id: "string.uuid",
	mediaId: "string.uuid",
	revision: "1 <= number.integer <= 9007199254740991",
	state: regionStateSchema,
	kind: "'person' | 'manual'",
	box: regionBoxSchema,
	stale: "boolean",
	sourceWidth: "number.integer & number.safe",
	sourceHeight: "number.integer & number.safe",
	score: "number | null",
	detector: "string | null",
	detectorVersion: "string | null",
	manualReason: "string | null",
	viewedAt: "string | null",
	links: regionLinkSchema.array(),
});
export const regionRefSchema = type({
	mediaId: "string.uuid",
	id: "string.uuid",
	revision: "1 <= number.integer <= 9007199254740991",
});
const regionExtractionFields = {
	ccip: "boolean",
	gemma2: "boolean",
	pixai: "boolean",
} as const;
export const regionExtractionSchema = type(regionExtractionFields);
export type RegionExtraction = typeof regionExtractionSchema.infer;
export const queueRegionsSchema = type({
	targets: regionRefSchema.array().atLeastLength(1).atMostLength(200),
	"register?": "boolean",
	"extraction?": regionExtractionSchema,
});
export type QueueRegions = typeof queueRegionsSchema.infer;
const nonEmptyRegionExtractionSchema = type({
	"+": "ignore",
	...regionExtractionFields,
})
	.narrow(
		(value, ctx) =>
			value.ccip ||
			value.gemma2 ||
			value.pixai ||
			ctx.reject({
				message: "At least one extraction target must be enabled",
			}),
	)
	.to(regionExtractionSchema);
export const regionJobSchema = regionRefSchema.merge({
	// Legacy jobs only have the optimistic revision and must match it exactly.
	"cropKey?": "string",
	"extraction?": nonEmptyRegionExtractionSchema,
});
export type RegionJob = typeof regionJobSchema.infer;

const regionTagExpectedSchema = type({
	id: "string.uuid",
	name: "string",
});
const regionTagEntrySchema = type({
	name: type("string.trim").to("string >= 1"),
	fromDictionary: "boolean",
});

export const regionChangeSchema = type({
	action: "'add'",
	mediaId: "string.uuid",
	box: regionBoxSchema,
	reason: "1 <= string <= 256",
})
	.or(
		regionRefSchema.merge({
			action: "'edit'",
			box: regionBoxSchema,
			reason: "1 <= string <= 256",
		}),
	)
	.or(
		regionRefSchema.merge({
			action: "'state'",
			state: regionStateSchema,
		}),
	)
	.or(
		regionRefSchema.merge({
			action: "'metadata'",
			metadata: regionMetaSchema,
		}),
	)
	.or(
		regionRefSchema.merge({
			action: "'link'",
			kind: regionKindSchema,
			targetId: "string.uuid",
			remove: "boolean",
		}),
	)
	.or(
		regionRefSchema.merge({
			action: "'tags'",
			expected: regionTagExpectedSchema.array(),
			entries: regionTagEntrySchema.array(),
		}),
	)
	.or(regionRefSchema.merge({ action: "'promote'" }))
	.or(regionRefSchema.merge({ action: "'view'" }))
	.or(regionRefSchema.merge({ action: "'delete'" }))
	.or(regionRefSchema.merge({ action: "'tag'" }));

export const regionSearchSchema = type({
	targets: regionTargetSchema.omit("name").array().atMostLength(20),
	sameRegion: "boolean",
	"groupByMedia?": "boolean",
	"limit?": "1 <= number.integer <= 25",
	offset: "0 <= number.integer <= 9007199254740991",
	favorite: "boolean",
	rating: "0 <= number.integer <= 5",
});
export type MediaRegion = typeof regionSchema.infer;
export type RegionRef = typeof regionRefSchema.infer;
export type RegionChange = typeof regionChangeSchema.infer;
export type RegionTarget = typeof regionTargetSchema.infer;
export type RegionSearch = typeof regionSearchSchema.infer;

// Legacy region authors remain round-trippable, but authors are managed on media only.
export const archivedRegionKinds = [...regionKinds, "author"] as const;

const archivedRegionKindSchema = type(
	"'tag' | 'character' | 'ip' | 'category' | 'project' | 'collection' | 'author'",
);
const archivedRegionLinkCollectionSchema = type({
	userId: "string.uuid",
	description: "string | null",
});
const archivedRegionLinkSchema = regionTargetSchema.merge({
	kind: archivedRegionKindSchema,
	// Absent in legacy archives. Never serialize user credentials.
	"collection?": archivedRegionLinkCollectionSchema,
	"accounts?": authorAccountInputSchema.array().atMostLength(100),
	origin: "'ai' | 'manual' | 'rejected'",
	confidence: "number | null",
});

// Keep rejected predictions and the detector's original box across manual edits.
export const archivedRegionSchema = regionSchema
	.omit("mediaId", "stale", "links")
	.merge({
		originalBox: regionBoxSchema.or("null"),
		originalDigest: "/^[0-9a-f]{64}$/ | null",
		links: archivedRegionLinkSchema.array(),
	});
export type ArchivedRegion = typeof archivedRegionSchema.infer;

export const similarRegionsPolicyVersionSchema = type(
	"'crop-ccip-v1' | 'media-ccip-v1' | 'all-ccip-v1' | 'crop-gemma2-v1' | 'media-gemma2-v1' | 'all-gemma2-v1'",
);

export const regionSimilarityStatusSchema = type({
	status: "'ready'",
	model: similarityModelSchema,
}).or({
	status: "'pending' | 'missing' | 'failed'",
});
export type RegionSimilarityStatus = typeof regionSimilarityStatusSchema.infer;

export const similarRegionsInputSchema = regionRefSchema.merge({
	topK: "1 <= number.integer <= 48",
	"model?": similarityModelSchema,
	"scope?": similarityScopeSchema,
	"allSources?": "boolean",
});

const similarRegionsPolicySchema = type({
	version: similarRegionsPolicyVersionSchema,
	model: "string",
	embeddingVersion: "number.integer & number.safe",
	modelRevision: "string",
	rendererVersion: "number.integer & number.safe",
	transparent: "false",
	metric: "'cosine'",
});

const similarRegionMatchSchema = regionRefSchema.merge({
	mediaSourceId: "string.uuid",
	"mediaType?": "'image' | 'video'",
	kind: "'full' | 'manual' | 'person'",
	box: regionBoxSchema.or("null"),
	label: "string",
	cosineDistance: "number",
});

export const similarRegionsResultSchema = type({
	status: "'ready' | 'unavailable'",
	scope: similarityScopeSchema,
	model: similarityModelSchema,
	policy: similarRegionsPolicySchema.or("null"),
	matches: similarRegionMatchSchema.array(),
});
export type SimilarRegionsInput = typeof similarRegionsInputSchema.infer;
export type SimilarRegionsResult = typeof similarRegionsResultSchema.infer;

export const regionReviewLocationSchema = type({
	status: "'pending' | 'ready' | 'reviewed'",
	"page?": "number.integer >= 1",
	"image?": "string.uuid",
});
export const regionReviewQuerySchema = type({
	"...": regionReviewLocationSchema,
	"after?": "string.uuid",
});
export const regionReviewBoxSchema = type({
	...regionBoxFields,
	id: "string.uuid",
	revision: "number.integer",
	state: "'candidate' | 'registered'",
});
export const regionReviewItemSchema = type({
	mediaId: "string.uuid",
	sourceId: "string.uuid",
	fileName: "string",
	sourceRevision: "string | null",
	boxes: regionReviewBoxSchema.array(),
});
export const regionReviewPageSchema = type({
	items: regionReviewItemSchema.array(),
	hasMore: "boolean",
	page: "number.integer >= 1",
	pageSize: "number.integer >= 1",
	counts: {
		pending: "number.integer >= 0",
		ready: "number.integer >= 0",
		reviewed: "number.integer >= 0",
	},
});
export type RegionReviewPage = typeof regionReviewPageSchema.infer;
export type RegionReviewLocation = typeof regionReviewLocationSchema.infer;
export const approveRegionsSchema = type({
	mediaId: "string.uuid",
	sourceRevision: "string",
	candidates: regionReviewBoxSchema.pick("id", "revision").array(),
});
export type RegionReviewQuery = typeof regionReviewQuerySchema.infer;
export type RegionReviewItem = typeof regionReviewItemSchema.infer;
export type ApproveRegions = typeof approveRegionsSchema.infer;
