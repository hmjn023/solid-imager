import * as ark from "../../validation";

/** Supported thumbnail dimensions in pixels. */
export const thumbnailSizeSchema = ark.union([
	ark.literal(256),
	ark.literal(512),
]);
export type ThumbnailSize = ark.Output<typeof thumbnailSizeSchema>;

/** Starts source-wide generation; defaults to size 512 and includes existing thumbnails. */
export const generateThumbnailsRequestSchema = ark.object({
	sourceId: ark.uuid(),
	size: thumbnailSizeSchema.optional().default(512),
	missingOnly: ark.boolean().optional().default(false),
});
export type GenerateThumbnailsRequest = ark.Output<
	typeof generateThumbnailsRequestSchema
>;

export const generateThumbnailsResponseSchema = ark.object({
	success: ark.boolean(),
	count: ark.number().int().nonnegative(),
	jobId: ark.uuid().optional(),
	message: ark.string(),
});
export type GenerateThumbnailsResponse = ark.Output<
	typeof generateThumbnailsResponseSchema
>;

export const generateThumbnailJobPayloadSchema = ark.object({
	mediaId: ark.uuid(),
	size: thumbnailSizeSchema,
});
export type GenerateThumbnailJobPayload = ark.Output<
	typeof generateThumbnailJobPayloadSchema
>;
