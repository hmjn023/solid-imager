import * as ark from "@solid-imager/core/validation";
import {
	downloadItemSchema as coreDownloadItemSchema,
	ugoiraMetadataSchema,
} from "@solid-imager/core/media";
import {
	authorPlatformSchema,
	submitAuthorAccountVerificationSchema,
} from "@solid-imager/core/authors";

export const submitAccountVerificationMessageSchema =
	submitAuthorAccountVerificationSchema.extend({
		type: ark.literal("SUBMIT_ACCOUNT_VERIFICATION"),
	});

export const authorSchema = ark.object({
	name: ark.string(),
	accountId: ark.string().nullable().optional(),
	remoteId: ark.string().nullable().optional(),
	profileUrl: ark.url().optional(),
	observedAt: ark.iso.datetime().optional(),
	platform: authorPlatformSchema.optional(),
});

export type Author = ark.Output<typeof authorSchema>;

export const downloadItemSchema = ark.object({
	// Required for download
	targetUrl: ark.string(),
	previewUrl: coreDownloadItemSchema.shape.previewUrl,

	// Metadata
	description: ark.string().nullable().optional(),
	createdAt: ark.string().optional(),
	ugoira: ugoiraMetadataSchema.optional(),

	// Relations
	sourceUrls: ark.array(ark.string()).optional(),
	authors: ark.array(authorSchema).optional(),
	tags: ark
		.array(
			ark.object({
				name: ark.string(),
				type: ark.enum(["positive", "negative"]).optional(),
				confidence: ark.number().optional(),
				source: ark.string().optional(),
			}),
		)
		.optional(),
	characters: ark
		.array(
			ark.object({
				name: ark.string(),
				description: ark.string().nullable().optional(),
				confidence: ark.number().optional(),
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
				confidence: ark.number().optional(),
				source: ark.string().optional(),
			}),
		)
		.optional(),

	// Technical
	cookies: ark.array(ark.unknown()).optional(),
	userAgent: ark.string().optional(),
});

export type DownloadItem = ark.Output<typeof downloadItemSchema>;

export const downloadMessageSchema = ark.object({
	type: ark.literal("DOWNLOAD"),
	data: downloadItemSchema,
});

export type DownloadMessage = ark.Output<typeof downloadMessageSchema>;

export const downloadBulkMessageSchema = ark.object({
	type: ark.literal("DOWNLOAD_BULK"),
	data: ark.array(downloadItemSchema),
});

export type DownloadBulkMessage = ark.Output<typeof downloadBulkMessageSchema>;

export const postDownloadMessageSchema = ark.object({
	type: ark.literal("POST_DOWNLOAD"),
	data: downloadItemSchema,
});

export type PostDownloadMessage = ark.Output<typeof postDownloadMessageSchema>;

export const postBulkMessageSchema = ark.object({
	type: ark.literal("POST_BULK"),
	data: ark.array(downloadItemSchema),
});

export type PostBulkMessage = ark.Output<typeof postBulkMessageSchema>;

export const mediaSourceSchema = ark.object({
	id: ark.string(),
	name: ark.string(),
	type: ark.string(),
});

export type MediaSource = ark.Output<typeof mediaSourceSchema>;

/** One persisted settings object prevents the active URL and server selections tearing apart. */
export const connectionSettingsSchema = ark.object({
	apiUrl: ark
		.url()
		.refine((url) => ["http:", "https:"].includes(new URL(url).protocol)),
	generation: ark.number().int().nonnegative(),
	selectedSourceIds: ark.record(ark.string(), ark.string()),
});
export type ConnectionSettings = ark.Output<typeof connectionSettingsSchema>;
export const sourcesResponseSchema = ark.discriminatedUnion("success", [
	ark.object({
		success: ark.literal(true),
		apiUrl: ark.string(),
		generation: ark.number().int().nonnegative(),
		sources: ark.array(mediaSourceSchema),
		selectedSourceId: ark.string().nullable(),
	}),
	ark.object({ success: ark.literal(false), error: ark.string() }),
]);
export type SourcesResponse = ark.Output<typeof sourcesResponseSchema>;
export const setApiUrlMessageSchema = ark.object({
	type: ark.literal("SET_API_URL"),
	apiUrl: connectionSettingsSchema.shape.apiUrl,
});
export const setSourceMessageSchema = ark.object({
	type: ark.literal("SET_SOURCE"),
	apiUrl: connectionSettingsSchema.shape.apiUrl,
	generation: ark.number().int().nonnegative(),
	sourceId: ark.string(),
});

export const getSourcesMessageSchema = ark.object({
	type: ark.literal("GET_SOURCES"),
});

export type GetSourcesMessage = ark.Output<typeof getSourcesMessageSchema>;

export const getCookiesMessageSchema = ark.object({
	type: ark.literal("GET_COOKIES"),
	url: ark.string(),
});

export type GetCookiesMessage = ark.Output<typeof getCookiesMessageSchema>;

export const getMetadataMessageSchema = ark.object({
	type: ark.literal("GET_METADATA"),
});

export type GetMetadataMessage = ark.Output<typeof getMetadataMessageSchema>;

export const downloadJsonMessageSchema = ark.object({
	type: ark.literal("DOWNLOAD_JSON_FROM_POPUP"),
});

export type DownloadJsonMessage = ark.Output<typeof downloadJsonMessageSchema>;

export const messageSchema = ark.discriminatedUnion("type", [
	downloadMessageSchema,
	downloadBulkMessageSchema,
	postDownloadMessageSchema,
	postBulkMessageSchema,
]);

export type Message = ark.Output<typeof messageSchema>;

export const extendedMessageSchema = ark.discriminatedUnion("type", [
	submitAccountVerificationMessageSchema,
	downloadMessageSchema,
	downloadBulkMessageSchema,
	postDownloadMessageSchema,
	postBulkMessageSchema,
	getSourcesMessageSchema,
	setApiUrlMessageSchema,
	setSourceMessageSchema,
	getMetadataMessageSchema,
	downloadJsonMessageSchema,
	getCookiesMessageSchema,
]);

export type ExtendedMessage = ark.Output<typeof extendedMessageSchema>;
