import "@solid-imager/core/ark-config";
import { type } from "arktype";
import { ugoiraMetadataSchema } from "@solid-imager/core/media";
import {
	authorPlatformSchema,
	submitAuthorAccountVerificationSchema,
} from "@solid-imager/core/authors";
import {
	httpUrlSchema,
	isSafeRecord,
	isoDatetimeSchema,
	urlSchema,
} from "@solid-imager/core/primitives";

const nonNegIntSchema = type("0 <= number.integer <= 9007199254740991");

const selectedSourceIdsSchema = type({
	"+": "ignore",
	"[string]": "string",
}).narrow(isSafeRecord);

export const submitAccountVerificationMessageSchema =
	submitAuthorAccountVerificationSchema.merge({
		type: "'SUBMIT_ACCOUNT_VERIFICATION'",
	});

export const authorSchema = type({
	name: "string",
	"accountId?": "string | null",
	"remoteId?": "string | null",
	"profileUrl?": urlSchema,
	"observedAt?": isoDatetimeSchema,
	"platform?": authorPlatformSchema,
});

export type Author = typeof authorSchema.infer;

export const downloadItemSchema = type({
	// Required for download
	targetUrl: "string",
	"previewUrl?": httpUrlSchema,

	// Metadata
	"description?": "string | null",
	"createdAt?": "string",
	"ugoira?": ugoiraMetadataSchema,

	// Relations
	"sourceUrls?": "string[]",
	"authors?": authorSchema.array(),
	"tags?": type({
		name: "string",
		"type?": "'positive' | 'negative'",
		"confidence?": "number",
		"source?": "string",
	}).array(),
	"characters?": type({
		name: "string",
		"description?": "string | null",
		"confidence?": "number",
		"linkedIps?": "string[]",
		"source?": "string",
	}).array(),
	"ips?": type({
		name: "string",
		"description?": "string | null",
		"confidence?": "number",
		"source?": "string",
	}).array(),

	// Technical
	"cookies?": "unknown[]",
	"userAgent?": "string",
});

export type DownloadItem = typeof downloadItemSchema.infer;

export const downloadItemArraySchema = downloadItemSchema.array();

export const downloadMessageSchema = type({
	type: "'DOWNLOAD'",
	data: downloadItemSchema,
});

export type DownloadMessage = typeof downloadMessageSchema.infer;

export const downloadBulkMessageSchema = type({
	type: "'DOWNLOAD_BULK'",
	data: downloadItemArraySchema,
});

export type DownloadBulkMessage = typeof downloadBulkMessageSchema.infer;

export const postDownloadMessageSchema = type({
	type: "'POST_DOWNLOAD'",
	data: downloadItemSchema,
});

export type PostDownloadMessage = typeof postDownloadMessageSchema.infer;

export const postBulkMessageSchema = type({
	type: "'POST_BULK'",
	data: downloadItemArraySchema,
});

export type PostBulkMessage = typeof postBulkMessageSchema.infer;

export const mediaSourceSchema = type({
	id: "string",
	name: "string",
	type: "string",
});

export type MediaSource = typeof mediaSourceSchema.infer;

/** One persisted settings object prevents the active URL and server selections tearing apart. */
export const connectionSettingsSchema = type({
	apiUrl: httpUrlSchema,
	generation: nonNegIntSchema,
	selectedSourceIds: selectedSourceIdsSchema,
});
export type ConnectionSettings = typeof connectionSettingsSchema.infer;

export const sourcesResponseSchema = type({
	success: "true",
	apiUrl: "string",
	generation: nonNegIntSchema,
	sources: mediaSourceSchema.array(),
	selectedSourceId: "string | null",
}).or({
	success: "false",
	error: type.string,
});
export type SourcesResponse = typeof sourcesResponseSchema.infer;

export const setApiUrlMessageSchema = type({
	type: "'SET_API_URL'",
	apiUrl: httpUrlSchema,
});

export const setSourceMessageSchema = type({
	type: "'SET_SOURCE'",
	apiUrl: httpUrlSchema,
	generation: nonNegIntSchema,
	sourceId: "string",
});

export const getSourcesMessageSchema = type({
	type: "'GET_SOURCES'",
});

export type GetSourcesMessage = typeof getSourcesMessageSchema.infer;

export const getCookiesMessageSchema = type({
	type: "'GET_COOKIES'",
	url: "string",
});

export type GetCookiesMessage = typeof getCookiesMessageSchema.infer;

export const getMetadataMessageSchema = type({
	type: "'GET_METADATA'",
});

export type GetMetadataMessage = typeof getMetadataMessageSchema.infer;

export const downloadJsonMessageSchema = type({
	type: "'DOWNLOAD_JSON_FROM_POPUP'",
});

export type DownloadJsonMessage = typeof downloadJsonMessageSchema.infer;

export const messageSchema = downloadMessageSchema
	.or(downloadBulkMessageSchema)
	.or(postDownloadMessageSchema)
	.or(postBulkMessageSchema);

export type Message = typeof messageSchema.infer;

export const extendedMessageSchema = submitAccountVerificationMessageSchema
	.or(downloadMessageSchema)
	.or(downloadBulkMessageSchema)
	.or(postDownloadMessageSchema)
	.or(postBulkMessageSchema)
	.or(getSourcesMessageSchema)
	.or(setApiUrlMessageSchema)
	.or(setSourceMessageSchema)
	.or(getMetadataMessageSchema)
	.or(downloadJsonMessageSchema)
	.or(getCookiesMessageSchema);

export type ExtendedMessage = typeof extendedMessageSchema.infer;
