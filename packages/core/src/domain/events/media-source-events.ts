import "../../ark.config";
import { type } from "arktype";
import { isPlainObject } from "../shared/primitives";

export const MediaAddedEventSchema = type({
	filePath: "string",
	"mediaId?": "string",
	"timestamp?": "string",
});
export type MediaAddedEvent = typeof MediaAddedEventSchema.infer;

export const MediaDeletedEventSchema = type({
	filePath: "string",
	"timestamp?": "string",
});
export type MediaDeletedEvent = typeof MediaDeletedEventSchema.infer;

export const MediaChangedEventSchema = type({
	filePath: "string",
	"mediaId?": "string",
	"timestamp?": "string",
});
export type MediaChangedEvent = typeof MediaChangedEventSchema.infer;

export const MediaCopiedEventSchema = type({
	sourceId: "string",
	media: "unknown",
	timestamp: "string",
});
export type MediaCopiedEvent = typeof MediaCopiedEventSchema.infer;

/** Move notification: type identifies the source or target side of the move. */
export const MediaMovedEventSchema = type({
	type: "'source' | 'target'",
	"mediaId?": "string",
	"targetId?": "string",
	"media?": "unknown",
	"sourceId?": "string",
	timestamp: "string",
});
export type MediaMovedEvent = typeof MediaMovedEventSchema.infer;

export const ThumbnailGeneratedEventSchema = type({
	mediaId: "string",
});
export type ThumbnailGeneratedEvent =
	typeof ThumbnailGeneratedEventSchema.infer;

export const AllJobsCompletedEventSchema = type({
	processed: "number",
});
export type AllJobsCompletedEvent = typeof AllJobsCompletedEventSchema.infer;

export const WatcherErrorEventSchema = type({
	"error?": "string",
}).narrow(isPlainObject);
export type WatcherErrorEvent = typeof WatcherErrorEventSchema.infer;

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
