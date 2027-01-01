/**
 * Media Domain Validation Schemas
 * Extracted from src/lib/schemas.ts during architecture reorganization
 */

import "../../ark.config";
import { type Out, type } from "arktype";
import {
	coercedDateSchema,
	coercedNonNegIntSchema,
	coercedPositiveIntSchema,
	httpUrlSchema,
	isoLocalDatetimeSchema,
	nullableCoercedDateSchema,
	nullableStrictDateSchema,
	strictDateSchema,
	toDate,
	toDateOrNull,
	urlSchema,
	uuidSchema,
} from "../shared/primitives";
import { archivedRegionSchema } from "../tagging/regions";
import { similarMediaScoreSchema } from "../tagging/schemas";
import {
	authorSchema,
	newAuthorSchema,
	importedAuthorSchema,
} from "../authors/schemas";
import { mediaSortSchema } from "../search/sort";
import { searchGroupSchema } from "../search/criteria";
import { workflowSchema } from "../tags/schemas";
import { ugoiraMetadataSchema } from "./ugoira-schemas";

const dateJsonMeta = {
	jsonSchema: {
		type: "string",
		format: "date-time",
		"x-native-type": "date",
	},
} as const;

const nullableDateJsonMeta = {
	jsonSchema: {
		anyOf: [
			{
				type: "string",
				format: "date-time",
				"x-native-type": "date",
			},
			{ type: "null" },
		],
	},
} as const;

const optionalCoercedDateSchema = type("unknown")
	.pipe((value) => (value === undefined ? undefined : toDate(value)))
	.to(strictDateSchema.or("undefined"))
	.configure(dateJsonMeta);

const nullishCoercedDateSchema = type("unknown")
	.pipe((value) => (value === undefined ? undefined : toDateOrNull(value)))
	.to(nullableStrictDateSchema.or("undefined"))
	.configure(nullableDateJsonMeta);

const contextCreatedAtSchema = type("unknown")
	.pipe((value) =>
		value === undefined || value === "" ? undefined : toDate(value),
	)
	.to(strictDateSchema.or("undefined"))
	.configure(dateJsonMeta);

// Preserve the public unknown input for callers validating raw search parameters.
// Include undefined before configuring metadata: optional/default properties
// otherwise add a union that loses the integer JSON Schema in ArkType.
const optionalCoercedPositiveIntSchema = coercedPositiveIntSchema
	.or("undefined")
	.configure(coercedPositiveIntSchema.meta)
	.as<(In: unknown) => Out<number | undefined>>();
const defaultOffsetSchema = coercedNonNegIntSchema
	.or("undefined")
	.configure(coercedNonNegIntSchema.meta)
	.as<(In: unknown) => Out<number>>();

const optionalFilteredSourceUrlsSchema = type("unknown")
	.pipe((value) => {
		if (value === undefined) return undefined;
		if (!Array.isArray(value)) return value;
		return value.flatMap((entry: unknown) =>
			typeof entry === "string" && /^https?:\/\/.+/.test(entry) ? [entry] : [],
		);
	})
	.to("string.url[] | undefined")
	.configure({
		jsonSchema: {
			type: "array",
			items: { type: "string", format: "uri" },
		},
	});

/**
 * ArkType schema for validating media types.
 * Allowed values are "image", "video", and "audio".
 */
export const mediaTypeSchema = type("'image' | 'video' | 'audio'");
export type MediaType = typeof mediaTypeSchema.infer;

/**
 * ArkType schema for validating the request body when adding new media.
 * Ensures all required fields for new media are present and correctly formatted.
 */
export const addMediaRequestSchema = type({
	mediaSourceId: uuidSchema.message("Invalid source ID format"),
	filePath: type.string.atLeastLength(1, "File path is required"),
	fileName: type.string.atLeastLength(1, "File name is required"),
	fileSize: type("number.integer & number.safe").moreThan(
		0,
		"File size must be a positive integer",
	),
	"createdAt?": optionalCoercedDateSchema,
	"modifiedAt?": optionalCoercedDateSchema,
	mediaType: mediaTypeSchema,
	description: "string | null",
	"sourceUrls?": "string.url[]",
	width: type("number.integer & number.safe").moreThan(
		0,
		"Width must be a positive integer",
	),
	height: type("number.integer & number.safe").moreThan(
		0,
		"Height must be a positive integer",
	),
});
export type AddMediaRequest = typeof addMediaRequestSchema.infer;

/** A named text entry extracted from image metadata. */
export const imageMetadataCommentSchema = type({
	keyword: type.string.atLeastLength(1, "keyword is required"),
	text: type.string.atLeastLength(1, "keyword is required"),
});

export type ImageMetadataComment = typeof imageMetadataCommentSchema.infer;

/**
 * ArkType schema for validating the request body when updating existing media.
 * All fields are optional, allowing partial updates.
 */
export const updateMediaRequestSchema = type({
	"filePath?": type.string.atLeastLength(1, "File path cannot be empty"),
	"fileName?": type.string.atLeastLength(1, "File name cannot be empty"),
	"fileSize?": type("number.integer & number.safe").moreThan(
		0,
		"File size must be a positive integer",
	),
	"createdAt?": optionalCoercedDateSchema,
	"modifiedAt?": optionalCoercedDateSchema,
	"updatedAt?": optionalCoercedDateSchema, // Keeping updatedAt for BC if needed, but modifiedAt is primary
	"mediaType?": mediaTypeSchema,
	"width?": type("number.integer & number.safe").moreThan(
		0,
		"Width must be a positive integer",
	),
	"height?": type("number.integer & number.safe").moreThan(
		0,
		"Height must be a positive integer",
	),
	"description?": "string | null",
	"sourceUrls?": urlSchema.message("Invalid URL format", "predicate").array(),
	"authors?": newAuthorSchema.array(),
	"characters?": type({
		name: "string",
		"confidence?": "number | null",
	}).array(),
	"ips?": type({
		name: "string",
		"confidence?": "number | null",
	}).array(),
});
export type UpdateMediaRequestInput = typeof updateMediaRequestSchema.inferIn;
export type UpdateMediaRequest = typeof updateMediaRequestSchema.infer;

/**
 * ArkType schema for validating a media ID.
 * Ensures the ID is a valid UUID format.
 */
export const mediaIdSchema = uuidSchema.message("Invalid media ID format");
export type MediaId = typeof mediaIdSchema.infer;

/**
 * ArkType schema for validating a source ID.
 * Ensures the ID is a valid UUID format.
 */
export const mediaSourceIdSchema = uuidSchema.message(
	"Invalid source ID format",
);
export type SourceId = typeof mediaSourceIdSchema.infer;

/**
 * ArkType schema for validating a directory path.
 * Ensures the path is a non-empty string.
 */
export const directoryPathSchema = type.string.atLeastLength(
	1,
	"Directory path is required",
);
export type DirectoryPath = typeof directoryPathSchema.infer;

/** Tags, prompt, and workflow extracted from a media file. */
export const extractedDataSchema = type({
	tags: type({
		name: "string",
		type: "'positive' | 'negative'",
	}).array(),
	prompt: "string | null",
	workflow: workflowSchema.or("null"),
});

export type ExtractedData = typeof extractedDataSchema.infer;

// Base schemas mirroring database tables
/** Associates a media item with its source. */
export const mediaLocationSchema = type({
	sourceId: "string.uuid",
	mediaId: "string.uuid",
});

/** Internal media record, including its source-relative file path. */
export const mediaSchema = type({
	id: "string.uuid",
	mediaSourceId: "string.uuid",
	filePath: "string",
	fileName: "string",
	mediaType: mediaTypeSchema,
	width: "number",
	height: "number",
	fileSize: "number | null",
	description: "string | null",
	createdAt: coercedDateSchema,
	modifiedAt: coercedDateSchema,
	indexedAt: coercedDateSchema,
	status: "'active' | 'archived' | 'deleted'",
});

export type Media = typeof mediaSchema.infer;

/** Client-facing media fields; excludes the internal file path. */
export const mediaSafeSchema = mediaSchema.pick(
	"id",
	"mediaSourceId",
	"fileName",
	"mediaType",
	"width",
	"height",
	"fileSize",
	"description",
	"createdAt",
	"modifiedAt",
	"indexedAt",
	"status",
);
export type MediaSafe = typeof mediaSafeSchema.infer;

/** Why an image is recommended alongside the current media. */
export const relatedMediaReasonSchema = type(
	"'similar' | 'character' | 'ip' | 'tag'",
);
export type RelatedMediaReason = typeof relatedMediaReasonSchema.infer;

/** Limit applies separately to recommendations and each category. */
export const relatedMediaRequestSchema = mediaLocationSchema.merge({
	limit: "1 <= number.integer <= 48 = 12",
	seed: "1 <= string <= 128 = 'default'",
});
export type RelatedMediaRequest = typeof relatedMediaRequestSchema.infer;
export type RelatedMediaRequestInput = typeof relatedMediaRequestSchema.inferIn;

export const relatedMediaItemSchema = type({
	media: mediaSafeSchema,
	reasons: relatedMediaReasonSchema.array().atLeastLength(1),
});
export type RelatedMediaItem = typeof relatedMediaItemSchema.infer;

/** Category results retain their ranking; recommendations are sampled independently. */
export const relatedMediaResponseSchema = type({
	items: relatedMediaItemSchema.array(),
	recommendations: relatedMediaItemSchema.array(),
	similarityStatus: "'available' | 'not_indexed' | 'unavailable'",
});
export type RelatedMediaResponse = typeof relatedMediaResponseSchema.infer;

/** Internal scored tag candidate; paths stay inside the application boundary. */
export const relatedMediaTagCandidateSchema = type({
	media: mediaSchema,
	score: "0 <= number <= 1",
});
export type RelatedMediaTagCandidate =
	typeof relatedMediaTagCandidateSchema.infer;

/** Bounded candidate metadata used to avoid repetitive recommendations. */
export const relatedMediaSignalsSchema = type({
	mediaId: "string.uuid",
	authorIds: "string.uuid[]",
	tagIds: "string.uuid[]",
});
export type RelatedMediaSignals = typeof relatedMediaSignalsSchema.infer;

export const mediaUrlSchema = type({
	id: "string.uuid",
	mediaId: "string.uuid",
	url: "string.url",
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
});

export type MediaUrl = typeof mediaUrlSchema.infer;

export const tagSchema = type({
	id: "string.uuid",
	name: "string",
	description: "string | null",
	attribute: "string | null",
	color: "string | null",
	source: "string",
	"authorId?": "string.uuid | null",
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
	type: "'positive' | 'negative'", // from mediaTags
	"confidence?": "number | null", // from mediaTags
});
export type MediaTag = typeof tagSchema.infer;

export const mediaCharacterIpSchema = type({
	id: "string.uuid",
	name: "string",
	"linkSource?": "string", // from characterIps source
});
export type MediaCharacterIp = typeof mediaCharacterIpSchema.infer;

export const characterSchema = type({
	id: "string.uuid",
	name: "string",
	description: "string | null",
	source: "string",
	"aliases?": "unknown", // jsonb
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
	"confidence?": "number | null", // from mediaCharacters
	"linkSource?": "string", // from mediaCharacters source
	ips: mediaCharacterIpSchema.array(), // from characterIps
});
export type MediaCharacter = typeof characterSchema.infer;

export const ipSchema = type({
	id: "string.uuid",
	name: "string",
	description: "string | null",
	source: "string",
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
	"confidence?": "number | null", // from mediaIps
	"linkSource?": "string", // from mediaIps source
});
export type MediaIp = typeof ipSchema.infer;

/** Generation parameters and metadata associated with a media item. */
export const mediaGenerationInfoSchema = type({
	mediaId: "string.uuid",
	metadata: "unknown",
	prompt: "string | null",
	negativePrompt: "string | null",
	workflow: "unknown",
	loras: "unknown",
	vae: "string | null",
	hypernetworks: "unknown",
	embeddings: "unknown",
	aiGenerated: "boolean",
	modelName: "string",
	seed: "number",
	cfgScale: "number",
	steps: "number",
});
export type MediaGenerationInfo = typeof mediaGenerationInfoSchema.infer;

const mediaSearchCursorSchema = type({
	id: "string.uuid",
	value: "string | null",
	total: "0 <= number.integer <= 9007199254740991",
});
export type MediaSearchCursor = typeof mediaSearchCursorSchema.infer;

function validCursorValue(
	sort: typeof mediaSortSchema.infer,
	value: string | null,
): boolean {
	if (value === null) return sort === "size";
	if (sort === "name") return !value.includes("\0");
	if (sort === "date" || sort === "modifiedAt" || sort === "indexedAt")
		return isoLocalDatetimeSchema.allows(value);
	if (!/^-?\d{1,19}$/.test(value)) return false;
	const number = BigInt(value);
	const limit =
		sort === "size" || sort === "resolution" ? 1n << 63n : 1n << 31n;
	return number >= -limit && number < limit;
}

/** Search conditions and pagination; offset remains the default for existing clients. */
export const mediaSearchRequestSchema = type({
	"condition?": searchGroupSchema,
	"sort?": mediaSortSchema,
	order: "'asc' | 'desc' = 'desc'",
	"limit?": optionalCoercedPositiveIntSchema,
	offset: defaultOffsetSchema.default(0),
	"pagination?": "'cursor'",
	"cursor?": mediaSearchCursorSchema,
}).narrow((input, ctx) => {
	// ArkType 3.0.11 probes narrow predicates with undefined during output JSON Schema generation.
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		return ctx.mustBe("an object");
	}
	const cursor = input.cursor;
	if (!cursor) return true;
	if (
		input.pagination !== "cursor" ||
		!validCursorValue(input.sort ?? "date", cursor.value)
	) {
		return ctx.reject({
			relativePath: ["cursor"],
			message: "Invalid search cursor",
		});
	}
	return true;
});

export type MediaSearchRequestInput = typeof mediaSearchRequestSchema.inferIn;
export type MediaSearchRequest = typeof mediaSearchRequestSchema.infer;

/** Search results and the total number of matching media items. */
export const mediaSearchResponseSchema = type({
	media: mediaSchema.array(),
	total: "number",
	"nextCursor?": mediaSearchCursorSchema.or("null"),
});

export type MediaSearchResponse = typeof mediaSearchResponseSchema.infer;

export function parseMediaSearchResponse(
	value: MediaSearchResponse,
): MediaSearchResponse {
	return mediaSearchResponseSchema.assert(value);
}

/** Search results with cosine distances keyed by media ID. */
export const similarMediaSearchResponseSchema = type({
	media: mediaSchema.array(),
	total: "number",
	scores: similarMediaScoreSchema.array(),
});

export type SimilarMediaSearchResponse =
	typeof similarMediaSearchResponseSchema.infer;

const mediaRatingSchema = type("0 <= number.integer <= 5");

/** Partial preference update requiring rating (an integer from 0 to 5), favorite, or both. */
export const mediaPreferencesPatchSchema = type({
	"rating?": mediaRatingSchema,
	"favorite?": "boolean",
}).narrow(
	(patch, ctx) =>
		// ArkType 3.0.11 probes narrow predicates with undefined during output JSON Schema generation.
		(typeof patch === "object" &&
			patch !== null &&
			!Array.isArray(patch) &&
			(patch.rating !== undefined || patch.favorite !== undefined)) ||
		ctx.reject({ message: "Specify rating or favorite" }),
);
export type MediaPreferencesPatch = typeof mediaPreferencesPatchSchema.infer;

/** Per-media preference and view activity, including the last viewed time. */
export const mediaActivitySchema = type({
	rating: mediaRatingSchema,
	favorite: "boolean",
	viewCount: "0 <= number.integer <= 9007199254740991",
	lastViewedAt: nullableCoercedDateSchema,
});
export type MediaActivity = typeof mediaActivitySchema.infer;

// Combined schema for the details endpoint
/** Media record with activity, generation information and associated entities. */
export const mediaDetailsSchema = mediaSchema.merge({
	activity: mediaActivitySchema,
	tags: tagSchema.array(),
	generationInfo: mediaGenerationInfoSchema.or("null"),
	authors: authorSchema.array(),
	urls: mediaUrlSchema.array(),
	characters: characterSchema.array(),
	ips: ipSchema.array(),
});

export type MediaDetails = typeof mediaDetailsSchema.infer;

// ============================================================================
// Base Schema: MediaMetadataContext
// Pure metadata without file information. Used as common interface for
// MediaProcessingService across all media registration flows.
// ============================================================================

/**
 * Base schema for media metadata context.
 * Contains only relational/contextual data, no physical file information.
 * This is the common interface used by MediaProcessingService.
 */
export const mediaMetadataContextSchema = type({
	"description?": "string | null",
	"createdAt?": contextCreatedAtSchema, // Original creation date (e.g., from social media post)
	"sourceUrls?": optionalFilteredSourceUrlsSchema,
	"authors?": newAuthorSchema.array(),
	"tags?": type({
		name: "string",
		"type?": "'positive' | 'negative'",
		"confidence?": "number | null",
		"source?": "string",
	}).array(),
	"characters?": type({
		name: "string",
		"description?": "string | null",
		"confidence?": "number | null",
		"linkedIps?": "string[]",
		"source?": "string",
	}).array(),
	"ips?": type({
		name: "string",
		"description?": "string | null",
		"confidence?": "number | null",
		"source?": "string",
	}).array(),
	"projects?": type({
		name: "string",
		"description?": "string | null",
	}).array(),
	"generationInfo?": type({
		"prompt?": "string | null",
		"negativePrompt?": "string | null",
		"modelName?": "string",
		"seed?": "number",
		"steps?": "number",
		"cfgScale?": "number",
		"aiGenerated?": "boolean",
		"workflow?": "unknown",
		"metadata?": "unknown",
	}).or("null"),
});

export type MediaMetadataContext = typeof mediaMetadataContextSchema.infer;

// ============================================================================
// Backup/Restore Schema: MediaDumpItem
// Extends MediaMetadataContext with physical file information.
// ============================================================================

/** Archive-only author list preserving IDs across media and region records. */
export const mediaDumpAuthorsSchema = importedAuthorSchema.array();

/** Archived region list stored alongside a backup media item. */
export const mediaDumpRegionsSchema = archivedRegionSchema.array();

// A review may exist without any boxes. Revisions include local timestamps,
// so only the original content digest can travel between libraries.
export const mediaDumpRegionReviewSchema = type({
	originalDigest: "/^[0-9a-f]{64}$/",
	reviewed: "boolean",
});

/**
 * Schema representing a single item in the backup dump.
 * Extends MediaMetadataContext with file-specific information.
 */
export const mediaDumpItemSchema = mediaMetadataContextSchema.merge({
	// Archive-only IDs keep name-only authors linked across media and region records.
	"authors?": mediaDumpAuthorsSchema,
	"regions?": mediaDumpRegionsSchema,
	"regionReview?": mediaDumpRegionReviewSchema,
	// Basic file info (ignored/generated on import for most fields)
	"id?": "string",
	"filePath?": "string",
	"fileName?": "string",
	"width?": "number",
	"height?": "number",
	"fileSize?": "number",
	"mediaType?": mediaTypeSchema,
	"createdAt?": optionalCoercedDateSchema,
	"modifiedAt?": optionalCoercedDateSchema,
	"indexedAt?": nullishCoercedDateSchema,
});

export type MediaDumpItem = typeof mediaDumpItemSchema.infer;

/**
 * Schema for items to be downloaded via the xtracter extension.
 * Extends the dump schema with download-specific technical fields.
 */
export const downloadItemSchema = mediaMetadataContextSchema.merge({
	// Specific required fields for download
	// Optional because restore items (from backup) might not have it,
	// but required for actual download jobs (validated in handler).
	"targetUrl?": urlSchema.message("Invalid target URL", "predicate"),
	"previewUrl?": httpUrlSchema,

	// Restore fields
	"filePath?": "string",
	"fileName?": "string",

	// Technical options
	"cookies?": "unknown[]",
	"userAgent?": "string",
	"ugoira?": ugoiraMetadataSchema,
});

export type DownloadItem = typeof downloadItemSchema.infer;

/** A queued import item, its creation time and optional target source. */
export const pendingImportJobSchema = type({
	id: "string",
	// Only expose fields used by the review screen. Download credentials stay server-side.
	item: downloadItemSchema.pick(
		"createdAt",
		"tags",
		"characters",
		"ips",
		"projects",
		"targetUrl",
		"previewUrl",
		"description",
		"fileName",
		"authors",
		"sourceUrls",
		"ugoira",
	),
	createdAt: coercedDateSchema,
	"targetSourceId?": "string",
});

export type PendingImportJob = typeof pendingImportJobSchema.infer;

export const pendingImportCountSchema = type({
	count: "0 <= number.integer <= 9007199254740991",
});

export type PendingImportCount = typeof pendingImportCountSchema.infer;

/** Submits one or more download items to a target source. */
export const bulkDownloadRequestSchema = type({
	mediaSourceId: uuidSchema.message("Invalid media source ID"),
	items: downloadItemSchema
		.array()
		.atLeastLength(1, "At least one item is required"),
});

export type BulkDownloadRequest = typeof bulkDownloadRequestSchema.infer;

export const bulkDownloadResponseSchema = type({
	success: "boolean",
	jobCount: "number",
	message: "string",
});

export type BulkDownloadResponse = typeof bulkDownloadResponseSchema.infer;

export {
	type Conflict,
	conflictSchema,
	type UploadMediaRequest,
	type UploadResponse,
	uploadMediaRequestSchema,
	uploadResponseSchema,
} from "./upload-schemas";

export const copyMediaRequestSchema = type({
	targetSourceId: uuidSchema.message("Invalid target source ID"),
});

export type CopyMediaRequest = typeof copyMediaRequestSchema.infer;

export const moveMediaRequestSchema = copyMediaRequestSchema;

export type MoveMediaRequest = typeof moveMediaRequestSchema.infer;

// ============================================================================
// Duplicate Detection Schemas
// ============================================================================

export const duplicateReasonSchema = type("'sourceUrl'");
export type DuplicateReason = typeof duplicateReasonSchema.infer;

export const duplicateMediaItemSchema = type({
	id: "string.uuid",
	mediaSourceId: "string.uuid",
	fileName: "string",
	filePath: "string",
	fileSize: "number | null",
	width: "number",
	height: "number",
	mediaType: mediaTypeSchema,
	createdAt: coercedDateSchema,
	modifiedAt: coercedDateSchema,
	sourceUrls: "string.url[]",
});
export type DuplicateMediaItem = typeof duplicateMediaItemSchema.infer;

/** Media grouped by a shared duplicate reason. */
export const duplicateGroupSchema = type({
	id: "string",
	reason: duplicateReasonSchema,
	media: duplicateMediaItemSchema.array(),
});
export type DuplicateGroup = typeof duplicateGroupSchema.infer;

export const findDuplicatesResponseSchema = type({
	groups: duplicateGroupSchema.array(),
});
export type FindDuplicatesResponse = typeof findDuplicatesResponseSchema.infer;

/** Duplicate search, optionally restricted to a single source. */
export const findDuplicatesRequestSchema = type({
	"mediaSourceId?": "string.uuid",
});
export type FindDuplicatesRequest = typeof findDuplicatesRequestSchema.infer;

/** Applies a partial update to selected media in one source. */
export const bulkEditMediaRequestSchema = type({
	mediaSourceId: uuidSchema.message("Invalid source ID format"),
	mediaIds: uuidSchema
		.message("Invalid media ID format")
		.array()
		.atLeastLength(1, "At least one media ID is required"),
	updates: updateMediaRequestSchema,
});
export type BulkEditMediaRequest = typeof bulkEditMediaRequestSchema.infer;

export const bulkDeleteMediaRequestSchema = type({
	mediaSourceId: uuidSchema.message("Invalid source ID format"),
	mediaIds: uuidSchema
		.message("Invalid media ID format")
		.array()
		.atLeastLength(1, "At least one media ID is required"),
});
export type BulkDeleteMediaRequest = typeof bulkDeleteMediaRequestSchema.infer;

/** Moves selected media to a destination path within the source. */
export const bulkMoveMediaRequestSchema = type({
	mediaSourceId: uuidSchema.message("Invalid source ID format"),
	mediaIds: uuidSchema
		.message("Invalid media ID format")
		.array()
		.atLeastLength(1, "At least one media ID is required"),
	destinationPath: type.string.atLeastLength(1, "Destination path is required"),
});
export type BulkMoveMediaRequest = typeof bulkMoveMediaRequestSchema.infer;

/** Adds and removes tag IDs on selected media. */
export const bulkTagMediaRequestSchema = type({
	mediaSourceId: uuidSchema.message("Invalid source ID format"),
	mediaIds: uuidSchema
		.message("Invalid media ID format")
		.array()
		.atLeastLength(1, "At least one media ID is required"),
	tagsToAdd: uuidSchema.message("Invalid tag ID format").array(),
	tagsToRemove: uuidSchema.message("Invalid tag ID format").array(),
});
export type BulkTagMediaRequest = typeof bulkTagMediaRequestSchema.infer;

export const updatePositiveMediaTagsSchema = type({
	mediaSourceId: "string.uuid",
	mediaId: "string.uuid",
	expected: type({ id: "string.uuid", name: "string" }).array(),
	entries: type({
		name: type("string.trim").to("string >= 1"),
		fromDictionary: "boolean",
	}).array(),
});
export type UpdatePositiveMediaTags =
	typeof updatePositiveMediaTagsSchema.infer;

/** Outcome of one item; messages are safe public text, never storage paths or exception details. */
export const bulkMediaItemResultSchema = type({
	mediaId: "string.uuid",
	status: "'succeeded'",
})
	.or({
		mediaId: "string.uuid",
		status: "'failed'",
		error: "string",
		"retryable?": "boolean",
	})
	.or({
		mediaId: "string.uuid",
		status: "'not_processed'",
		error: "string",
	});
export type BulkMediaItemResult = typeof bulkMediaItemResultSchema.infer;
export const bulkMediaOperationResultSchema = type({
	success: "boolean",
	items: bulkMediaItemResultSchema.array(),
});
export type BulkMediaOperationResult =
	typeof bulkMediaOperationResultSchema.infer;

/** Copies selected media to another source. */
export const bulkCopyToSourceMediaRequestSchema = type({
	mediaSourceId: uuidSchema.message("Invalid source ID format"),
	mediaIds: uuidSchema
		.message("Invalid media ID format")
		.array()
		.atLeastLength(1, "At least one media ID is required"),
	targetSourceId: uuidSchema.message("Invalid target source ID format"),
});
export type BulkCopyToSourceMediaRequest =
	typeof bulkCopyToSourceMediaRequestSchema.infer;

/** Moves selected media to another source. */
export const bulkMoveToSourceMediaRequestSchema = type({
	mediaSourceId: uuidSchema.message("Invalid source ID format"),
	mediaIds: uuidSchema
		.message("Invalid media ID format")
		.array()
		.atLeastLength(1, "At least one media ID is required"),
	targetSourceId: uuidSchema.message("Invalid target source ID format"),
});
export type BulkMoveToSourceMediaRequest =
	typeof bulkMoveToSourceMediaRequestSchema.infer;
