/**
 * Media Domain Validation Schemas
 * Extracted from src/lib/schemas.ts during architecture reorganization
 */

import * as ark from "../../validation";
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

/**
 * ArkType schema for validating media types.
 * Allowed values are "image", "video", and "audio".
 */
export const mediaTypeSchema = ark.enum(["image", "video", "audio"]);
export type MediaType = ark.Output<typeof mediaTypeSchema>;

/**
 * ArkType schema for validating the request body when adding new media.
 * Ensures all required fields for new media are present and correctly formatted.
 */
export const addMediaRequestSchema = ark.object({
	mediaSourceId: ark.uuid({ error: "Invalid source ID format" }),
	filePath: ark.string().min(1, "File path is required"),
	fileName: ark.string().min(1, "File name is required"),
	fileSize: ark.number().int().positive("File size must be a positive integer"),
	createdAt: ark.coerce.date().optional(),
	modifiedAt: ark.coerce.date().optional(),
	mediaType: mediaTypeSchema,
	description: ark.string().nullable(),
	sourceUrls: ark.array(ark.url()).optional(),
	width: ark.number().int().positive("Width must be a positive integer"),
	height: ark.number().int().positive("Height must be a positive integer"),
});
export type AddMediaRequest = ark.Output<typeof addMediaRequestSchema>;

/** A named text entry extracted from image metadata. */
export const imageMetadataCommentSchema = ark.object({
	keyword: ark.string().min(1, "keyword is required"),
	text: ark.string().min(1, "keyword is required"),
});

export type ImageMetadataComment = ark.Output<
	typeof imageMetadataCommentSchema
>;

/**
 * ArkType schema for validating the request body when updating existing media.
 * All fields are optional, allowing partial updates.
 */
export const updateMediaRequestSchema = ark.object({
	filePath: ark.string().min(1, "File path cannot be empty").optional(),
	fileName: ark.string().min(1, "File name cannot be empty").optional(),
	fileSize: ark
		.number()
		.int()
		.positive("File size must be a positive integer")
		.optional(),
	createdAt: ark.coerce.date().optional(),
	modifiedAt: ark.coerce.date().optional(),
	updatedAt: ark.coerce.date().optional(), // Keeping updatedAt for BC if needed, but modifiedAt is primary
	mediaType: mediaTypeSchema.optional(),
	width: ark
		.number()
		.int()
		.positive("Width must be a positive integer")
		.optional(),
	height: ark
		.number()
		.int()
		.positive("Height must be a positive integer")
		.optional(),
	description: ark.string().nullable().optional(),
	sourceUrls: ark.array(ark.url("Invalid URL format")).optional(),
	authors: ark.array(newAuthorSchema).optional(),
	characters: ark
		.array(
			ark.object({
				name: ark.string(),
				confidence: ark.number().nullable().optional(),
			}),
		)
		.optional(),
	ips: ark
		.array(
			ark.object({
				name: ark.string(),
				confidence: ark.number().nullable().optional(),
			}),
		)
		.optional(),
});
export type UpdateMediaRequestInput = ark.Input<
	typeof updateMediaRequestSchema
>;
export type UpdateMediaRequest = ark.Output<typeof updateMediaRequestSchema>;

/**
 * ArkType schema for validating a media ID.
 * Ensures the ID is a valid UUID format.
 */
export const mediaIdSchema = ark.uuid({
	error: "Invalid media ID format",
});
export type MediaId = ark.Output<typeof mediaIdSchema>;

/**
 * ArkType schema for validating a source ID.
 * Ensures the ID is a valid UUID format.
 */
export const mediaSourceIdSchema = ark.uuid({
	error: "Invalid source ID format",
});
export type SourceId = ark.Output<typeof mediaSourceIdSchema>;

/**
 * ArkType schema for validating a directory path.
 * Ensures the path is a non-empty string.
 */
export const directoryPathSchema = ark
	.string()
	.min(1, "Directory path is required");
export type DirectoryPath = ark.Output<typeof directoryPathSchema>;

/** Tags, prompt, and workflow extracted from a media file. */
export const extractedDataSchema = ark.object({
	tags: ark.array(
		ark.object({
			name: ark.string(),
			type: ark.enum(["positive", "negative"]),
		}),
	),
	prompt: ark.string().nullable(),
	workflow: workflowSchema.nullable(),
});

export type ExtractedData = ark.Output<typeof extractedDataSchema>;

// Base schemas mirroring database tables
/** Associates a media item with its source. */
export const mediaLocationSchema = ark.object({
	sourceId: ark.uuid(),
	mediaId: ark.uuid(),
});

/** Internal media record, including its source-relative file path. */
export const mediaSchema = ark.object({
	id: ark.uuid(),
	mediaSourceId: ark.uuid(),
	filePath: ark.string(),
	fileName: ark.string(),
	mediaType: mediaTypeSchema,
	width: ark.number(),
	height: ark.number(),
	fileSize: ark.number().nullable(),
	description: ark.string().nullable(),
	createdAt: ark.coerce.date(),
	modifiedAt: ark.coerce.date(),
	indexedAt: ark.coerce.date(),
	status: ark.enum(["active", "archived", "deleted"]),
});

export type Media = ark.Output<typeof mediaSchema>;

/** Client-facing media fields; excludes the internal file path. */
export const mediaSafeSchema = mediaSchema.pick({
	id: true,
	mediaSourceId: true,
	fileName: true,
	mediaType: true,
	width: true,
	height: true,
	fileSize: true,
	description: true,
	createdAt: true,
	modifiedAt: true,
	indexedAt: true,
	status: true,
});
export type MediaSafe = ark.Output<typeof mediaSafeSchema>;

/** Why an image is recommended alongside the current media. */
export const relatedMediaReasonSchema = ark.enum([
	"similar",
	"character",
	"ip",
	"tag",
]);
export type RelatedMediaReason = ark.Output<typeof relatedMediaReasonSchema>;

/** Limit applies separately to recommendations and each category. */
export const relatedMediaRequestSchema = mediaLocationSchema.extend({
	limit: ark.number().int().min(1).max(48).default(12),
	seed: ark.string().min(1).max(128).default("default"),
});
export type RelatedMediaRequest = ark.Output<typeof relatedMediaRequestSchema>;
export type RelatedMediaRequestInput = ark.Input<
	typeof relatedMediaRequestSchema
>;

export const relatedMediaItemSchema = ark.object({
	media: mediaSafeSchema,
	reasons: ark.array(relatedMediaReasonSchema).min(1),
});
export type RelatedMediaItem = ark.Output<typeof relatedMediaItemSchema>;

/** Category results retain their ranking; recommendations are sampled independently. */
export const relatedMediaResponseSchema = ark.object({
	items: ark.array(relatedMediaItemSchema),
	recommendations: ark.array(relatedMediaItemSchema),
	similarityStatus: ark.enum(["available", "not_indexed", "unavailable"]),
});
export type RelatedMediaResponse = ark.Output<
	typeof relatedMediaResponseSchema
>;

/** Internal scored tag candidate; paths stay inside the application boundary. */
export const relatedMediaTagCandidateSchema = ark.object({
	media: mediaSchema,
	score: ark.number().min(0).max(1),
});
export type RelatedMediaTagCandidate = ark.Output<
	typeof relatedMediaTagCandidateSchema
>;

/** Bounded candidate metadata used to avoid repetitive recommendations. */
export const relatedMediaSignalsSchema = ark.object({
	mediaId: ark.uuid(),
	authorIds: ark.array(ark.uuid()),
	tagIds: ark.array(ark.uuid()),
});
export type RelatedMediaSignals = ark.Output<typeof relatedMediaSignalsSchema>;

export const mediaUrlSchema = ark.object({
	id: ark.uuid(),
	mediaId: ark.uuid(),
	url: ark.url(),
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
});

export type MediaUrl = ark.Output<typeof mediaUrlSchema>;

export const tagSchema = ark.object({
	id: ark.uuid(),
	name: ark.string(),
	description: ark.string().nullable(),
	attribute: ark.string().nullable(),
	color: ark.string().nullable(),
	source: ark.string(),
	authorId: ark.uuid().nullable().optional(),
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
	type: ark.enum(["positive", "negative"]), // from mediaTags
	confidence: ark.number().nullable().optional(), // from mediaTags
});
// ...existing code...
export type MediaTag = ark.Output<typeof tagSchema>;

export const characterSchema = ark.object({
	id: ark.uuid(),
	name: ark.string(),
	description: ark.string().nullable(),
	source: ark.string(),
	aliases: ark.unknown().nullable().optional(), // jsonb
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
	confidence: ark.number().nullable().optional(), // from mediaCharacters
	linkSource: ark.string().optional(), // from mediaCharacters source
});
export type MediaCharacter = ark.Output<typeof characterSchema>;

export const ipSchema = ark.object({
	id: ark.uuid(),
	name: ark.string(),
	description: ark.string().nullable(),
	source: ark.string(),
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
	confidence: ark.number().nullable().optional(), // from mediaIps
	linkSource: ark.string().optional(), // from mediaIps source
});
export type MediaIp = ark.Output<typeof ipSchema>;

/** Generation parameters and metadata associated with a media item. */
export const mediaGenerationInfoSchema = ark.object({
	mediaId: ark.uuid(),
	metadata: ark.unknown().nullable(),
	prompt: ark.string().nullable(),
	negativePrompt: ark.string().nullable(),
	workflow: ark.unknown().nullable(),
	loras: ark.unknown().nullable(),
	vae: ark.string().nullable(),
	hypernetworks: ark.unknown().nullable(),
	embeddings: ark.unknown().nullable(),
	aiGenerated: ark.boolean(),
	modelName: ark.string(),
	seed: ark.number(),
	cfgScale: ark.number(),
	steps: ark.number(),
});
export type MediaGenerationInfo = ark.Output<typeof mediaGenerationInfoSchema>;

const mediaSearchCursorSchema = ark.object({
	id: ark.uuid(),
	value: ark.string().nullable(),
	total: ark.number().int().nonnegative(),
});
export type MediaSearchCursor = ark.Output<typeof mediaSearchCursorSchema>;

const localDatetimeSchema = ark.iso.datetime({ local: true });

function validCursorValue(
	sort: ark.Output<typeof mediaSortSchema>,
	value: string | null,
): boolean {
	if (value === null) return sort === "size";
	if (sort === "name") return !value.includes("\0");
	if (sort === "date" || sort === "modifiedAt" || sort === "indexedAt")
		return localDatetimeSchema.safeParse(value).success;
	if (!/^-?\d{1,19}$/.test(value)) return false;
	const number = BigInt(value);
	const limit =
		sort === "size" || sort === "resolution" ? 1n << 63n : 1n << 31n;
	return number >= -limit && number < limit;
}

/** Search conditions and pagination; offset remains the default for existing clients. */
export const mediaSearchRequestSchema = ark
	.object({
		condition: searchGroupSchema.optional(),
		sort: mediaSortSchema.optional(),
		order: ark.enum(["asc", "desc"]).default("desc"),
		limit: ark.coerce.number().int().positive().optional(),
		offset: ark.coerce.number().int().nonnegative().default(0),
		pagination: ark.literal("cursor").optional(),
		cursor: mediaSearchCursorSchema.optional(),
	})
	.superRefine((input, ctx) => {
		const cursor = input.cursor;
		if (!cursor) return;
		if (
			input.pagination !== "cursor" ||
			!validCursorValue(input.sort ?? "date", cursor.value)
		) {
			ctx.addIssue({
				code: "custom",
				path: ["cursor"],
				message: "Invalid search cursor",
			});
		}
	});

export type MediaSearchRequestInput = ark.Input<
	typeof mediaSearchRequestSchema
>;
export type MediaSearchRequest = ark.Output<typeof mediaSearchRequestSchema>;

/** Search results and the total number of matching media items. */
export const mediaSearchResponseSchema = ark.object({
	media: ark.array(mediaSchema),
	total: ark.number(),
	nextCursor: mediaSearchCursorSchema.nullable().optional(),
});

export type MediaSearchResponse = ark.Output<typeof mediaSearchResponseSchema>;

/** Search results with cosine distances keyed by media ID. */
export const similarMediaSearchResponseSchema = ark.object({
	media: ark.array(mediaSchema),
	total: ark.number(),
	scores: ark.array(similarMediaScoreSchema),
});

export type SimilarMediaSearchResponse = ark.Output<
	typeof similarMediaSearchResponseSchema
>;

const mediaRatingSchema = ark.number().int().min(0).max(5);

/** Partial preference update requiring rating (an integer from 0 to 5), favorite, or both. */
export const mediaPreferencesPatchSchema = ark
	.object({
		rating: mediaRatingSchema.optional(),
		favorite: ark.boolean().optional(),
	})
	.refine(
		(patch) => patch.rating !== undefined || patch.favorite !== undefined,
		{
			error: "Specify rating or favorite",
		},
	);
export type MediaPreferencesPatch = ark.Output<
	typeof mediaPreferencesPatchSchema
>;

/** Per-media preference and view activity, including the last viewed time. */
export const mediaActivitySchema = ark.object({
	rating: mediaRatingSchema,
	favorite: ark.boolean(),
	viewCount: ark.number().int().nonnegative(),
	lastViewedAt: ark.coerce.date().nullable(),
});
export type MediaActivity = ark.Output<typeof mediaActivitySchema>;

// Combined schema for the details endpoint
/** Media record with activity, generation information and associated entities. */
export const mediaDetailsSchema = mediaSchema.extend({
	activity: mediaActivitySchema,
	tags: ark.array(tagSchema),
	generationInfo: mediaGenerationInfoSchema.nullable(),
	authors: ark.array(authorSchema),
	urls: ark.array(mediaUrlSchema),
	characters: ark.array(characterSchema),
	ips: ark.array(ipSchema),
});

export type MediaDetails = ark.Output<typeof mediaDetailsSchema>;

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
export const mediaMetadataContextSchema = ark.object({
	description: ark.string().nullable().optional(),
	createdAt: ark
		.union([ark.literal("").transform(() => undefined), ark.coerce.date()])
		.optional(), // Original creation date (e.g., from social media post)
	sourceUrls: ark
		.preprocess(
			(val) =>
				Array.isArray(val)
					? val.flatMap((v: unknown) => {
							if (typeof v === "string" && /^https?:\/\/.+/.test(v)) return [v];
							return [];
						})
					: val,
			ark.array(ark.url()),
		)
		.optional(),
	authors: ark.array(newAuthorSchema).optional(),
	tags: ark
		.array(
			ark.object({
				name: ark.string(),
				type: ark.enum(["positive", "negative"]).optional(),
				confidence: ark.number().nullable().optional(),
				source: ark.string().optional(),
			}),
		)
		.optional(),
	characters: ark
		.array(
			ark.object({
				name: ark.string(),
				description: ark.string().nullable().optional(),
				confidence: ark.number().nullable().optional(),
				linkedIps: ark.array(ark.string()).optional(),
				source: ark.string().optional(),
			}),
		)
		.optional(),
	ips: ark
		.array(
			ark.object({
				name: ark.string(),
				description: ark.string().nullable().optional(),
				confidence: ark.number().nullable().optional(),
				source: ark.string().optional(),
			}),
		)
		.optional(),
	projects: ark
		.array(
			ark.object({
				name: ark.string(),
				description: ark.string().nullable().optional(),
			}),
		)
		.optional(),
	generationInfo: ark
		.object({
			prompt: ark.string().nullable().optional(),
			negativePrompt: ark.string().nullable().optional(),
			modelName: ark.string().optional(),
			seed: ark.number().optional(),
			steps: ark.number().optional(),
			cfgScale: ark.number().optional(),
			aiGenerated: ark.boolean().optional(),
			workflow: ark.unknown().nullable().optional(),
			metadata: ark.unknown().nullable().optional(),
		})
		.nullable()
		.optional(),
});

export type MediaMetadataContext = ark.Output<
	typeof mediaMetadataContextSchema
>;

// ============================================================================
// Backup/Restore Schema: MediaDumpItem
// Extends MediaMetadataContext with physical file information.
// ============================================================================

/**
 * Schema representing a single item in the backup dump.
 * Extends MediaMetadataContext with file-specific information.
 */
export const mediaDumpItemSchema = mediaMetadataContextSchema.extend({
	// Archive-only IDs keep name-only authors linked across media and region records.
	authors: ark.array(importedAuthorSchema).optional(),
	regions: ark.array(archivedRegionSchema).optional(),
	// Basic file info (ignored/generated on import for most fields)
	id: ark.string().optional(),
	filePath: ark.string().optional(),
	fileName: ark.string().optional(),
	width: ark.number().optional(),
	height: ark.number().optional(),
	fileSize: ark.number().optional(),
	mediaType: ark.enum(["image", "video", "audio"]).optional(),
	createdAt: ark.coerce.date().optional(),
	modifiedAt: ark.coerce.date().optional(),
	indexedAt: ark.coerce.date().nullish(),
});

export type MediaDumpItem = ark.Output<typeof mediaDumpItemSchema>;

/**
 * Schema for items to be downloaded via the xtracter extension.
 * Extends the dump schema with download-specific technical fields.
 */
export const downloadItemSchema = mediaMetadataContextSchema.extend({
	// Specific required fields for download
	// Optional because restore items (from backup) might not have it,
	// but required for actual download jobs (validated in handler).
	targetUrl: ark.url("Invalid target URL").optional(),
	previewUrl: ark.url({ protocol: /^https?$/ }).optional(),

	// Restore fields
	filePath: ark.string().optional(),
	fileName: ark.string().optional(),

	// Technical options
	cookies: ark.array(ark.unknown()).optional(),
	userAgent: ark.string().optional(),
	ugoira: ugoiraMetadataSchema.optional(),
});

export type DownloadItem = ark.Output<typeof downloadItemSchema>;

/** A queued import item, its creation time and optional target source. */
export const pendingImportJobSchema = ark.object({
	id: ark.string(),
	// Only expose fields used by the review screen. Download credentials stay server-side.
	item: downloadItemSchema.pick({
		createdAt: true,
		tags: true,
		characters: true,
		ips: true,
		projects: true,
		targetUrl: true,
		previewUrl: true,
		description: true,
		fileName: true,
		authors: true,
		sourceUrls: true,
		ugoira: true,
	}),
	createdAt: ark.coerce.date(),
	targetSourceId: ark.string().optional(),
});

export type PendingImportJob = ark.Output<typeof pendingImportJobSchema>;

export const pendingImportCountSchema = ark.object({
	count: ark.number().int().nonnegative(),
});

export type PendingImportCount = ark.Output<typeof pendingImportCountSchema>;

/** Submits one or more download items to a target source. */
export const bulkDownloadRequestSchema = ark.object({
	mediaSourceId: ark.uuid({ error: "Invalid media source ID" }),
	items: ark.array(downloadItemSchema).min(1, "At least one item is required"),
});

export type BulkDownloadRequest = ark.Output<typeof bulkDownloadRequestSchema>;

export const bulkDownloadResponseSchema = ark.object({
	success: ark.boolean(),
	jobCount: ark.number(),
	message: ark.string(),
});

export type BulkDownloadResponse = ark.Output<
	typeof bulkDownloadResponseSchema
>;

export {
	type Conflict,
	conflictSchema,
	type UploadMediaRequest,
	type UploadResponse,
	uploadMediaRequestSchema,
	uploadResponseSchema,
} from "./upload-schemas";

export const copyMediaRequestSchema = ark.object({
	targetSourceId: ark.uuid({
		error: "Invalid target source ID",
	}),
});

export type CopyMediaRequest = ark.Output<typeof copyMediaRequestSchema>;

export const moveMediaRequestSchema = copyMediaRequestSchema;

export type MoveMediaRequest = ark.Output<typeof moveMediaRequestSchema>;

// ============================================================================
// Duplicate Detection Schemas
// ============================================================================

export const duplicateReasonSchema = ark.enum(["sourceUrl"]);
export type DuplicateReason = ark.Output<typeof duplicateReasonSchema>;

export const duplicateMediaItemSchema = ark.object({
	id: ark.uuid(),
	mediaSourceId: ark.uuid(),
	fileName: ark.string(),
	filePath: ark.string(),
	fileSize: ark.number().nullable(),
	width: ark.number(),
	height: ark.number(),
	mediaType: ark.enum(["image", "video", "audio"]),
	createdAt: ark.coerce.date(),
	modifiedAt: ark.coerce.date(),
	sourceUrls: ark.array(ark.url()),
});
export type DuplicateMediaItem = ark.Output<typeof duplicateMediaItemSchema>;

/** Media grouped by a shared duplicate reason. */
export const duplicateGroupSchema = ark.object({
	id: ark.string(),
	reason: duplicateReasonSchema,
	media: ark.array(duplicateMediaItemSchema),
});
export type DuplicateGroup = ark.Output<typeof duplicateGroupSchema>;

export const findDuplicatesResponseSchema = ark.object({
	groups: ark.array(duplicateGroupSchema),
});
export type FindDuplicatesResponse = ark.Output<
	typeof findDuplicatesResponseSchema
>;

/** Duplicate search, optionally restricted to a single source. */
export const findDuplicatesRequestSchema = ark.object({
	mediaSourceId: ark.uuid().optional(),
});
export type FindDuplicatesRequest = ark.Output<
	typeof findDuplicatesRequestSchema
>;

/** Applies a partial update to selected media in one source. */
export const bulkEditMediaRequestSchema = ark.object({
	mediaSourceId: ark.uuid("Invalid source ID format"),
	mediaIds: ark
		.array(ark.uuid("Invalid media ID format"))
		.min(1, "At least one media ID is required"),
	updates: updateMediaRequestSchema,
});
export type BulkEditMediaRequest = ark.Output<
	typeof bulkEditMediaRequestSchema
>;

export const bulkDeleteMediaRequestSchema = ark.object({
	mediaSourceId: ark.uuid("Invalid source ID format"),
	mediaIds: ark
		.array(ark.uuid("Invalid media ID format"))
		.min(1, "At least one media ID is required"),
});
export type BulkDeleteMediaRequest = ark.Output<
	typeof bulkDeleteMediaRequestSchema
>;

/** Moves selected media to a destination path within the source. */
export const bulkMoveMediaRequestSchema = ark.object({
	mediaSourceId: ark.uuid("Invalid source ID format"),
	mediaIds: ark
		.array(ark.uuid("Invalid media ID format"))
		.min(1, "At least one media ID is required"),
	destinationPath: ark.string().min(1, "Destination path is required"),
});
export type BulkMoveMediaRequest = ark.Output<
	typeof bulkMoveMediaRequestSchema
>;

/** Adds and removes tag IDs on selected media. */
export const bulkTagMediaRequestSchema = ark.object({
	mediaSourceId: ark.uuid("Invalid source ID format"),
	mediaIds: ark
		.array(ark.uuid("Invalid media ID format"))
		.min(1, "At least one media ID is required"),
	tagsToAdd: ark.array(ark.uuid("Invalid tag ID format")),
	tagsToRemove: ark.array(ark.uuid("Invalid tag ID format")),
});
export type BulkTagMediaRequest = ark.Output<typeof bulkTagMediaRequestSchema>;

export const updatePositiveMediaTagsSchema = ark.object({
	mediaSourceId: ark.uuid(),
	mediaId: ark.uuid(),
	expected: ark.array(ark.object({ id: ark.uuid(), name: ark.string() })),
	entries: ark.array(
		ark.object({
			name: ark.string().trim().min(1),
			fromDictionary: ark.boolean(),
		}),
	),
});
export type UpdatePositiveMediaTags = ark.Output<
	typeof updatePositiveMediaTagsSchema
>;

/** Outcome of one item; messages are safe public text, never storage paths or exception details. */
export const bulkMediaItemResultSchema = ark.discriminatedUnion("status", [
	ark.object({ mediaId: ark.uuid(), status: ark.literal("succeeded") }),
	ark.object({
		mediaId: ark.uuid(),
		status: ark.literal("failed"),
		error: ark.string(),
		retryable: ark.boolean().optional(),
	}),
	ark.object({
		mediaId: ark.uuid(),
		status: ark.literal("not_processed"),
		error: ark.string(),
	}),
]);
export type BulkMediaItemResult = ark.Output<typeof bulkMediaItemResultSchema>;
export const bulkMediaOperationResultSchema = ark.object({
	success: ark.boolean(),
	items: ark.array(bulkMediaItemResultSchema),
});
export type BulkMediaOperationResult = ark.Output<
	typeof bulkMediaOperationResultSchema
>;

/** Copies selected media to another source. */
export const bulkCopyToSourceMediaRequestSchema = ark.object({
	mediaSourceId: ark.uuid("Invalid source ID format"),
	mediaIds: ark
		.array(ark.uuid("Invalid media ID format"))
		.min(1, "At least one media ID is required"),
	targetSourceId: ark.uuid("Invalid target source ID format"),
});
export type BulkCopyToSourceMediaRequest = ark.Output<
	typeof bulkCopyToSourceMediaRequestSchema
>;

/** Moves selected media to another source. */
export const bulkMoveToSourceMediaRequestSchema = ark.object({
	mediaSourceId: ark.uuid("Invalid source ID format"),
	mediaIds: ark
		.array(ark.uuid("Invalid media ID format"))
		.min(1, "At least one media ID is required"),
	targetSourceId: ark.uuid("Invalid target source ID format"),
});
export type BulkMoveToSourceMediaRequest = ark.Output<
	typeof bulkMoveToSourceMediaRequestSchema
>;
