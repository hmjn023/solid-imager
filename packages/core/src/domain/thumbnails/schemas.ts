import "../../ark.config";
import { type } from "arktype";
import { uuidSchema } from "../shared/primitives";

/** Supported thumbnail dimensions in pixels. */
export const thumbnailSizeSchema = type("256 | 512");
export type ThumbnailSize = typeof thumbnailSizeSchema.infer;

/** Starts source-wide generation; defaults to size 512 and includes existing thumbnails. */
export const generateThumbnailsRequestSchema = type({
	sourceId: uuidSchema,
	size: thumbnailSizeSchema.default(512),
	missingOnly: "boolean = false",
});
export type GenerateThumbnailsRequest =
	typeof generateThumbnailsRequestSchema.infer;

export const generateThumbnailsResponseSchema = type({
	success: "boolean",
	count: "0 <= number.integer <= 9007199254740991",
	"jobId?": uuidSchema,
	message: "string",
});
export type GenerateThumbnailsResponse =
	typeof generateThumbnailsResponseSchema.infer;

export const generateThumbnailJobPayloadSchema = type({
	mediaId: uuidSchema,
	size: thumbnailSizeSchema,
});
export type GenerateThumbnailJobPayload =
	typeof generateThumbnailJobPayloadSchema.infer;
