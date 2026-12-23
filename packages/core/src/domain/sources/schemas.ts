/**
 * Sources Domain Validation Schemas
 * Extracted from src/lib/schemas.ts during architecture reorganization
 */

import * as ark from "../../validation";

export const mediaSourceIdSchema = ark.uuid({
	error: "Invalid source ID format",
});
export type MedioaSourceId = ark.Output<typeof mediaSourceIdSchema>;

/** Connection settings for a local filesystem source. */
export const localConnectionSchema = ark.object({
	path: ark.string().min(1, "Path is required"),
});
export type LocalConnection = ark.Output<typeof localConnectionSchema>;

/** Connection settings for an SFTP source, potentially including credentials. */
export const sftpConnectionSchema = ark.object({
	host: ark.string(),
	port: ark.number().int().positive(),
	username: ark.string(),
	password: ark.string().optional(),
	privateKey: ark.string().optional(),
	remotePath: ark.string(),
});
export type SftpConnection = ark.Output<typeof sftpConnectionSchema>;

/** Connection settings for an S3 source, potentially including credentials. */
export const s3ConnectionSchema = ark.object({
	region: ark.string(),
	bucket: ark.string(),
	accessKeyId: ark.string(),
	secretAccessKey: ark.string(),
	prefix: ark.string().optional(),
});
export type S3Connection = ark.Output<typeof s3ConnectionSchema>;

/** Supported source connection settings; may contain sensitive credentials. */
export const connectionInfoSchema = ark.union([
	localConnectionSchema,
	sftpConnectionSchema,
	s3ConnectionSchema,
]);
export type ConnectionInfo = ark.Output<typeof connectionInfoSchema>;

export const mediaSourceTypeEnumSchema = ark.enum(["local", "sftp", "s3"]);
export type MediaSourceTypeEnum = ark.Output<typeof mediaSourceTypeEnumSchema>;

/** Synchronization state reported for a media source. */
export const mediaSourceSyncStateSchema = ark.enum([
	"idle",
	"syncing",
	"error",
]);
export type MediaSourceSyncState = ark.Output<
	typeof mediaSourceSyncStateSchema
>;

const syncCounts = {
	sourceId: ark.uuid(),
	added: ark.number().int().nonnegative(),
	deleted: ark.number().int().nonnegative(),
	failed: ark.number().int().nonnegative(),
};

/** Final outcome of one directory scan, including committed work on partial failure. */
function syncResult<S extends Record<string, ark.Node>>(extra: S) {
	const directorySyncCountsSchema = ark.object({ ...extra, ...syncCounts });
	return ark.discriminatedUnion("success", [
		directorySyncCountsSchema.extend({ success: ark.literal(true) }),
		directorySyncCountsSchema.extend({
			success: ark.literal(false),
			error: ark.string(),
			// Partial: traversal finished and its outcome was saved; only individual
			// files failed. Fatal: synchronization could not be safely initialized/finalized.
			failureKind: ark.enum(["partial", "fatal"]),
		}),
	]);
}
export const directorySyncResultSchema = syncResult({});
export const sourceSyncResultSchema = syncResult({ id: ark.uuid() });
export type DirectorySyncResult = ark.Output<typeof directorySyncResultSchema>;

/** Source information and its current synchronization state. */
export const mediaSourceInfoSchema = ark.object({
	id: ark.uuid().optional(),
	name: ark.string(),
	description: ark.string().nullable(),
	type: mediaSourceTypeEnumSchema,
	connectionInfo: connectionInfoSchema,
});
export type MediaSourceInfo = ark.Output<typeof mediaSourceInfoSchema>;

/** File system change observed for a media source. */
export const fileSystemEventSchema = ark.object({
	type: ark.enum(["added", "deleted", "modified"]),
	mediaSourceId: ark.string(),
	filePath: ark.string(),
	timestamp: ark.coerce.date(),
});
export type FileSystemEvent = ark.Output<typeof fileSystemEventSchema>;

export const createDirectoryRequestSchema = ark.object({
	path: ark.string(),
	name: ark.string(),
	recursive: ark.boolean().optional(),
});
export type CreateDirectoryRequest = ark.Output<
	typeof createDirectoryRequestSchema
>;

export const deleteDirectoryRequestSchema = ark.object({
	path: ark.string(),
	force: ark.boolean().optional(),
});
export type DeleteDirectoryRequest = ark.Output<
	typeof deleteDirectoryRequestSchema
>;

export const updateDirectoryRequestSchema = ark.object({
	oldPath: ark.string(),
	newPath: ark.string(),
});
export type UpdateDirectoryRequest = ark.Output<
	typeof updateDirectoryRequestSchema
>;

export const cloneSourceRequestSchema = ark.object({
	newName: ark.string(),
});
export type CloneSourceRequest = ark.Output<typeof cloneSourceRequestSchema>;

// Safe schemas for API responses (masking secrets)
export const safeSftpConnectionSchema = sftpConnectionSchema.omit({
	password: true,
	privateKey: true,
});

export const safeS3ConnectionSchema = s3ConnectionSchema.omit({
	accessKeyId: true,
	secretAccessKey: true,
});

export const safeConnectionInfoSchema = ark.union([
	localConnectionSchema,
	safeSftpConnectionSchema,
	safeS3ConnectionSchema,
]);

export const safeMediaSourceSchema = mediaSourceInfoSchema.extend({
	connectionInfo: safeConnectionInfoSchema,
	mediaCount: ark.number().int().nonnegative().optional(),
	syncStatus: mediaSourceSyncStateSchema.optional(),
	lastSyncStartedAt: ark.coerce.date().nullable().optional(),
	lastSyncCompletedAt: ark.coerce.date().nullable().optional(),
	lastSyncError: ark.string().nullable().optional(),
});

export type SafeMediaSource = ark.Output<typeof safeMediaSourceSchema>;

export const mediaSourceStatusSchema = ark.object({
	mediaSourceId: ark.uuid(),
	status: ark.enum(["active", "error"]),
	message: ark.string().optional(),
	lastChecked: ark.coerce.date(),
});
export type MediaSourceStatus = ark.Output<typeof mediaSourceStatusSchema>;
