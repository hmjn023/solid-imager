import "../../ark.config";
import { type } from "arktype";
import {
	coercedDateSchema,
	nullableCoercedDateSchema,
	uuidSchema,
} from "../shared/primitives";
import { searchGroupSchema } from "../search/criteria";
import { TAG_DICTIONARY_JOB } from "../tags/dictionary-job";
import { importWorkProgressSchema } from "./import-batch";

export const jobStatusSchema = type(
	"'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled'",
);
export type JobStatus = typeof jobStatusSchema.infer;

/** Retry only work with repeatable, claim-guarded writes. */
export const AUTO_RETRY_TYPES = [
	"extract_ccip_vector",
	"extract_embedding_vector",
	TAG_DICTIONARY_JOB,
] as const;
// These additional handlers may retry only a fenced media ticket invalidated by configuration changes.
export const CONFIG_RETRY_TICKET_TYPES = [
	"processMedia",
	"generate_thumbnail",
	"auto_tagging",
] as const;
export const MAX_JOB_RETRIES = 3;

/** A processor's proposed outcome; cancellation is resolved atomically in storage. */
export const jobAttemptOutcomeSchema = type({
	status: "'completed'",
	result: "unknown",
})
	.or({
		status: "'failed'",
		error: "string",
		"retryable?": "boolean",
		// Only the worker preflight may retry a non-idempotent handler that never ran.
		"beforeStart?": "true",
	})
	.or({
		status: "'cancelled'",
	});
export type JobAttemptOutcome = typeof jobAttemptOutcomeSchema.infer;
export const jobTerminalStatusSchema = type(
	"'completed' | 'failed' | 'cancelled'",
);
export type JobTerminalStatus = typeof jobTerminalStatusSchema.infer;

/** Job types whose progress is aggregated from child jobs. */
export const batchParentJobTypes = [
	"region_detection_parent",
	"batch_ccip_parent",
	"bulk_tagging_parent",
	"thumbnail_generation_parent",
	"import_batch_parent",
	"batch_embedding_parent",
] as const;

/** Tests whether a job type represents a batch parent. */
export function isBatchParentJobType(type: string): boolean {
	return batchParentJobTypes.some((parentType) => parentType === type);
}

/** Embedding batches already had fixed items before the itemized marker existed. */
export function canResumeCancelledItems(type: string, progress: unknown) {
	return (
		type === "batch_embedding_parent" ||
		(isBatchParentJobType(type) &&
			typeof progress === "object" &&
			progress !== null &&
			"itemized" in progress &&
			progress.itemized === true)
	);
}

/** These parents keep one target record per input and durable work for each stage. */
export function hasBatchTargetHistory(type: string, progress?: unknown) {
	return (
		type === "import_batch_parent" || canResumeCancelledItems(type, progress)
	);
}

/** Older terminal batches kept their targets in direct worker jobs. Read only. */
export function legacyBatchTargetType(
	type: string,
	status: JobStatus,
	progress: unknown,
) {
	if (
		hasBatchTargetHistory(type, progress) ||
		(status !== "completed" && status !== "failed" && status !== "cancelled")
	)
		return;
	switch (type) {
		case "bulk_tagging_parent":
			return "auto_tagging";
		case "batch_ccip_parent":
			return "extract_ccip_vector";
		case "thumbnail_generation_parent":
			return "generate_thumbnail";
	}
}

export function canCancelJobType(type: string, progress?: unknown) {
	return (
		hasBatchTargetHistory(type, progress) ||
		(!isBatchParentJobType(type) && type !== "import_batch_target")
	);
}

export function canDeleteJob(
	job: Pick<JobDto, "status" | "type" | "parentId">,
) {
	return (
		!job.parentId &&
		job.type !== "import_request" &&
		job.type !== "import_batch_target" &&
		(job.status === "completed" ||
			job.status === "failed" ||
			job.status === "cancelled")
	);
}

/** Batch history and approval requests cannot be retried as standalone worker jobs. */
export function canRetryJob(job: {
	status: string;
	type?: string;
	parentId?: string | null;
	progress?: { failed: number; itemized?: boolean; cancelled?: number } | null;
}): boolean {
	if (job.type && hasBatchTargetHistory(job.type, job.progress))
		return (
			(job.status === "failed" || job.status === "cancelled") &&
			!job.parentId &&
			((job.progress?.failed ?? 1) > 0 ||
				(canResumeCancelledItems(job.type, job.progress) &&
					(job.progress?.cancelled ?? 0) > 0))
		);
	return (
		job.status === "failed" &&
		!job.parentId &&
		job.type !== "import_request" &&
		job.type !== "import_batch_target" &&
		job.type !== "extract_embedding_batch" &&
		job.type !== TAG_DICTIONARY_JOB &&
		!isBatchParentJobType(job.type ?? "")
	);
}

/** Batch counts, or null when progress is unavailable for the job. */
const jobProgressCountsSchema = type({
	processed: "0 <= number.integer <= 9007199254740991",
	failed: "0 <= number.integer <= 9007199254740991",
	"cancelled?": "0 <= number.integer <= 9007199254740991",
	total: "0 <= number.integer <= 9007199254740991",
});

export const jobProgressSchema = jobProgressCountsSchema
	.merge({
		"itemized?": "boolean",
		"importWork?": importWorkProgressSchema.describe(
			"Work counts and overall progress for an active import.",
		),
	})
	.or("null");

const jobArtifactSchema = type({
	fileName: "string",
	contentType: "string",
	size: "0 <= number.integer <= 9007199254740991 | null",
});

/**
 * Public job representation. Raw payload/result JSON is deliberately omitted
 * because job payloads may contain local paths or other implementation data.
 */
export const jobDtoSchema = type({
	id: "string.uuid",
	type: "string",
	mediaSourceId: "string.uuid | null",
	status: jobStatusSchema,
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
	parentId: "string.uuid | null",
	error: "string | null",
	cancelRequestedAt: nullableCoercedDateSchema,
	cancelledAt: nullableCoercedDateSchema,
	attemptCount: "0 <= number.integer <= 9007199254740991",
	startedAt: nullableCoercedDateSchema,
	finishedAt: nullableCoercedDateSchema,
	targetMediaId: "string.uuid | null",
	targetMediaModifiedAt: nullableCoercedDateSchema,
	progress: jobProgressSchema,
	artifact: jobArtifactSchema.or("null"),
});
export type JobDto = typeof jobDtoSchema.infer;

/** Job listing filtered before pagination and counting. Active includes queued and running jobs. */
export const jobListRequestSchema = type({
	"status?": jobStatusSchema.or("'active'"),
	"type?": "string >= 1",
	limit: "1 <= number.integer <= 200 = 50",
	offset: "0 <= number.integer <= 9007199254740991 = 0",
});
export type JobListRequest = typeof jobListRequestSchema.infer;

export const jobListResponseSchema = type({
	items: jobDtoSchema.array(),
	total: "0 <= number.integer <= 9007199254740991",
});
export type JobListResponse = typeof jobListResponseSchema.infer;

export const jobIdRequestSchema = type({
	id: "string.uuid",
});
export const retryJobRequestSchema = jobIdRequestSchema.merge({
	"replacementUploadId?": "string.uuid",
});
export type JobIdRequest = typeof jobIdRequestSchema.infer;

/** Maximum media IDs accepted in a single scoped source export request. */
export const MAX_SOURCE_EXPORT_MEDIA_IDS = 50_000;

/**
 * Target selection for a source export job.
 * - `all`: export every media item in the source.
 * - `mediaIds`: export only matching IDs belonging to the target source (empty array exports 0 items).
 * - `search`: export all pages matching the search condition within the target source (0 matches exports 0 items).
 */
export const sourceExportScopeSchema = type({
	"+": "reject",
	type: "'all'",
})
	.or({
		"+": "reject",
		type: "'mediaIds'",
		mediaIds: uuidSchema.array().atMostLength(MAX_SOURCE_EXPORT_MEDIA_IDS),
	})
	.or({
		"+": "reject",
		type: "'search'",
		condition: searchGroupSchema,
	});
export type SourceExportScope = typeof sourceExportScopeSchema.infer;

/**
 * Optional provenance (`source`) filter for exported tags, characters, and IPs.
 * When a facet list is provided it overrides `sources` for that facet; an empty array matches no links.
 * When omitted, all links are exported with their `source` preserved.
 */
export const sourceExportProvenanceFilterSchema = type({
	"+": "reject",
	"sources?": type("string >= 1").array(),
	"tags?": type("string >= 1").array(),
	"characters?": type("string >= 1").array(),
	"ips?": type("string >= 1").array(),
});
export type SourceExportProvenanceFilter =
	typeof sourceExportProvenanceFilterSchema.infer;

/** Export format, image inclusion flag, optional target scope, and optional provenance filter. */
export const sourceExportJobPayloadSchema = type({
	mode: "'ndjson' | 'tar'",
	includeImages: "boolean",
	"scope?": sourceExportScopeSchema,
	"provenance?": sourceExportProvenanceFilterSchema,
});
export type SourceExportJobPayload = typeof sourceExportJobPayloadSchema.infer;

/** Restore format and server-side path to the input archive or dump. */
export const sourceRestoreJobPayloadSchema = type({
	mode: "'ndjson' | 'tar'",
	inputPath: "string >= 1",
});
export type SourceRestoreJobPayload =
	typeof sourceRestoreJobPayloadSchema.infer;

export const batchTargetsInputSchema = jobIdRequestSchema.merge({
	limit: "1 <= number.integer <= 200 = 25",
	offset: "0 <= number.integer <= 9007199254740991 = 0",
});

export const importStageTypeSchema = type(
	"'downloadImage' | 'import_upload' | 'import_register' | 'processMedia' | 'auto_tagging' | 'extract_embedding_vector' | 'extract_ccip_vector'",
);

const importStageProgressSchema = jobProgressCountsSchema.merge({
	type: importStageTypeSchema,
	pending: "0 <= number.integer <= 9007199254740991",
	running: "0 <= number.integer <= 9007199254740991",
	cancelled: "0 <= number.integer <= 9007199254740991",
});

const batchTargetItemSchema = type({
	label: "string",
	mediaId: "string.uuid | null",
	mediaSourceId: "string.uuid | null",
	mediaModifiedAt: nullableCoercedDateSchema,
	status: jobStatusSchema.or("null"),
	skipped: "boolean",
	stage: "string | null",
	"uploadReservationId?": "string.uuid | null",
});

export const batchTargetsSchema = type({
	items: batchTargetItemSchema.array(),
	total: "0 <= number.integer <= 9007199254740991",
	"stages?": importStageProgressSchema
		.array()
		.describe(
			"Counts of scheduled work across the entire import batch, independent of target pagination.",
		),
});
export type BatchTargets = typeof batchTargetsSchema.infer;
