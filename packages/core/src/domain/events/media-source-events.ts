import * as ark from "../../validation";

export const MediaAddedEventSchema = ark.object({
	filePath: ark.string(),
	mediaId: ark.string().optional(),
	timestamp: ark.string().optional(),
});
export type MediaAddedEvent = ark.Output<typeof MediaAddedEventSchema>;

export const MediaDeletedEventSchema = ark.object({
	filePath: ark.string(),
	timestamp: ark.string().optional(),
});
export type MediaDeletedEvent = ark.Output<typeof MediaDeletedEventSchema>;

export const MediaChangedEventSchema = ark.object({
	filePath: ark.string(),
	mediaId: ark.string().optional(),
	timestamp: ark.string().optional(),
});
export type MediaChangedEvent = ark.Output<typeof MediaChangedEventSchema>;

export const MediaCopiedEventSchema = ark.object({
	sourceId: ark.string(),
	media: ark.unknown(),
	timestamp: ark.string(),
});
export type MediaCopiedEvent = ark.Output<typeof MediaCopiedEventSchema>;

/** Move notification: type identifies the source or target side of the move. */
export const MediaMovedEventSchema = ark.object({
	type: ark.enum(["source", "target"]),
	mediaId: ark.string().optional(),
	targetId: ark.string().optional(),
	media: ark.unknown().optional(),
	sourceId: ark.string().optional(),
	timestamp: ark.string(),
});
export type MediaMovedEvent = ark.Output<typeof MediaMovedEventSchema>;

export const ThumbnailGeneratedEventSchema = ark.object({
	mediaId: ark.string(),
});
export type ThumbnailGeneratedEvent = ark.Output<
	typeof ThumbnailGeneratedEventSchema
>;

export const AllJobsCompletedEventSchema = ark.object({
	processed: ark.number(),
});
export type AllJobsCompletedEvent = ark.Output<
	typeof AllJobsCompletedEventSchema
>;

export const WatcherErrorEventSchema = ark.object({
	error: ark.string().optional(),
});
export type WatcherErrorEvent = ark.Output<typeof WatcherErrorEventSchema>;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks the required filePath only; optional fields are not fully schema-validated. */
export function isValidMediaAdded(data: unknown): data is MediaAddedEvent {
	return isRecord(data) && typeof data.filePath === "string";
}

/** Checks the required filePath only; optional fields are not fully schema-validated. */
export function isValidMediaDeleted(data: unknown): data is MediaDeletedEvent {
	return isRecord(data) && typeof data.filePath === "string";
}

/** Checks the required filePath only; optional fields are not fully schema-validated. */
export function isValidMediaChanged(data: unknown): data is MediaChangedEvent {
	return isRecord(data) && typeof data.filePath === "string";
}

/** Checks sourceId and timestamp without validating the media payload. */
export function isValidMediaCopied(data: unknown): data is MediaCopiedEvent {
	return (
		isRecord(data) &&
		typeof data.sourceId === "string" &&
		typeof data.timestamp === "string"
	);
}

/** Checks the move side and timestamp without validating optional fields. */
export function isValidMediaMoved(data: unknown): data is MediaMovedEvent {
	return (
		isRecord(data) &&
		(data.type === "source" || data.type === "target") &&
		typeof data.timestamp === "string"
	);
}

export function isValidThumbnailGenerated(
	data: unknown,
): data is ThumbnailGeneratedEvent {
	return isRecord(data) && typeof data.mediaId === "string";
}

export function isValidAllJobsCompleted(
	data: unknown,
): data is AllJobsCompletedEvent {
	return isRecord(data) && typeof data.processed === "number";
}

/** Requires an error string, although the event schema also permits an omitted error. */
export function isValidWatcherError(data: unknown): data is WatcherErrorEvent {
	return isRecord(data) && typeof data.error === "string";
}
