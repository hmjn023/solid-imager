import "../../ark.config";
import { type } from "arktype";
import {
	coercedDateSchema,
	toDateOrNull,
	uuidSchema,
} from "../shared/primitives";

/**
 * Sources Domain Validation Schemas
 * Extracted from src/lib/schemas.ts during architecture reorganization
 */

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

const optionalNullableCoercedDateSchema = type("unknown")
	.pipe((value) => (value === undefined ? undefined : toDateOrNull(value)))
	.to(type("Date | null | undefined").configure(nullableDateJsonMeta))
	.configure(nullableDateJsonMeta);

export const mediaSourceIdSchema = uuidSchema.message(
	"Invalid source ID format",
	"pattern",
);
export type MedioaSourceId = typeof mediaSourceIdSchema.infer;

/** Connection settings for a local filesystem source. */
export const localConnectionSchema = type({
	path: type.string.atLeastLength(1, "Path is required"),
});
export type LocalConnection = typeof localConnectionSchema.infer;

/** Connection settings for an SFTP source, potentially including credentials. */
export const sftpConnectionSchema = type({
	host: "string",
	port: "1 <= number.integer <= 9007199254740991",
	username: "string",
	"password?": "string",
	"privateKey?": "string",
	remotePath: "string",
});
export type SftpConnection = typeof sftpConnectionSchema.infer;

/** Connection settings for an S3 source, potentially including credentials. */
export const s3ConnectionSchema = type({
	region: "string",
	bucket: "string",
	accessKeyId: "string",
	secretAccessKey: "string",
	"prefix?": "string",
});
export type S3Connection = typeof s3ConnectionSchema.infer;

/** Supported source connection settings; may contain sensitive credentials. */
export const connectionInfoSchema = localConnectionSchema
	.or(sftpConnectionSchema)
	.or(s3ConnectionSchema);
export type ConnectionInfo = typeof connectionInfoSchema.infer;

export const mediaSourceTypeEnumSchema = type("'local' | 'sftp' | 's3'");
export type MediaSourceTypeEnum = typeof mediaSourceTypeEnumSchema.infer;

/** Synchronization state reported for a media source. */
export const mediaSourceSyncStateSchema = type("'idle' | 'syncing' | 'error'");
export type MediaSourceSyncState = typeof mediaSourceSyncStateSchema.infer;

const syncCountsSchema = type({
	sourceId: uuidSchema,
	added: "0 <= number.integer <= 9007199254740991",
	deleted: "0 <= number.integer <= 9007199254740991",
	failed: "0 <= number.integer <= 9007199254740991",
});

/** Final outcome of one directory scan, including committed work on partial failure. */
export const directorySyncResultSchema = syncCountsSchema
	.merge({
		success: "true",
	})
	.or(
		syncCountsSchema.merge({
			success: "false",
			error: "string",
			// Partial: traversal finished and its outcome was saved; only individual
			// files failed. Fatal: synchronization could not be safely initialized/finalized.
			failureKind: "'partial' | 'fatal'",
		}),
	);

export const sourceSyncResultSchema = syncCountsSchema
	.merge({
		id: uuidSchema,
		success: "true",
	})
	.or(
		syncCountsSchema.merge({
			id: uuidSchema,
			success: "false",
			error: "string",
			failureKind: "'partial' | 'fatal'",
		}),
	);
export type DirectorySyncResult = typeof directorySyncResultSchema.infer;

/** Source information and its current synchronization state. */
export const mediaSourceInfoSchema = type({
	"id?": uuidSchema,
	name: "string",
	description: "string | null",
	type: mediaSourceTypeEnumSchema,
	connectionInfo: connectionInfoSchema,
});
export type MediaSourceInfo = typeof mediaSourceInfoSchema.infer;

/** File system change observed for a media source. */
export const fileSystemEventSchema = type({
	type: "'added' | 'deleted' | 'modified'",
	mediaSourceId: "string",
	filePath: "string",
	timestamp: coercedDateSchema,
});
export type FileSystemEvent = typeof fileSystemEventSchema.infer;

export const createDirectoryRequestSchema = type({
	path: "string",
	name: "string",
	"recursive?": "boolean",
});
export type CreateDirectoryRequest = typeof createDirectoryRequestSchema.infer;

export const deleteDirectoryRequestSchema = type({
	path: "string",
	"force?": "boolean",
});
export type DeleteDirectoryRequest = typeof deleteDirectoryRequestSchema.infer;

export const updateDirectoryRequestSchema = type({
	oldPath: "string",
	newPath: "string",
});
export type UpdateDirectoryRequest = typeof updateDirectoryRequestSchema.infer;

export const cloneSourceRequestSchema = type({
	newName: "string",
});
export type CloneSourceRequest = typeof cloneSourceRequestSchema.infer;

// Safe schemas for API responses (masking secrets)
export const safeSftpConnectionSchema = sftpConnectionSchema.omit(
	"password",
	"privateKey",
);

export const safeS3ConnectionSchema = s3ConnectionSchema.omit(
	"accessKeyId",
	"secretAccessKey",
);

export const safeConnectionInfoSchema = localConnectionSchema
	.or(safeSftpConnectionSchema)
	.or(safeS3ConnectionSchema);

export const safeMediaSourceSchema = mediaSourceInfoSchema.merge({
	connectionInfo: safeConnectionInfoSchema,
	"mediaCount?": "0 <= number.integer <= 9007199254740991",
	"syncStatus?": mediaSourceSyncStateSchema,
	"lastSyncStartedAt?": optionalNullableCoercedDateSchema,
	"lastSyncCompletedAt?": optionalNullableCoercedDateSchema,
	"lastSyncError?": "string | null",
});

export type SafeMediaSource = typeof safeMediaSourceSchema.infer;

export const mediaSourceStatusSchema = type({
	mediaSourceId: uuidSchema,
	status: "'active' | 'error'",
	"message?": "string",
	lastChecked: coercedDateSchema,
});
export type MediaSourceStatus = typeof mediaSourceStatusSchema.infer;
