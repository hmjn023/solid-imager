import * as ark from "../../validation";
import { TAG_DICTIONARY_JOB } from "../tags/dictionary-job";
import { importWorkProgressSchema } from "./import-batch";

export const jobStatusSchema = ark.enum([
	"pending",
	"in_progress",
	"completed",
	"failed",
	"cancelled",
]);
export type JobStatus = ark.Output<typeof jobStatusSchema>;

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
export const jobAttemptOutcomeSchema = ark.discriminatedUnion("status", [
	ark.object({ status: ark.literal("completed"), result: ark.unknown() }),
	ark.object({
		status: ark.literal("failed"),
		error: ark.string(),
		retryable: ark.boolean().optional(),
		// Only the worker preflight may retry a non-idempotent handler that never ran.
		beforeStart: ark.literal(true).optional(),
	}),
	ark.object({ status: ark.literal("cancelled") }),
]);
export type JobAttemptOutcome = ark.Output<typeof jobAttemptOutcomeSchema>;
export const jobTerminalStatusSchema = ark.enum([
	"completed",
	"failed",
	"cancelled",
]);
export type JobTerminalStatus = ark.Output<typeof jobTerminalStatusSchema>;

/** Job types whose progress is aggregated from child jobs. */
export const batchParentJobTypes = [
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
const jobProgressCountsSchema = ark.object({
	processed: ark.number().int().nonnegative(),
	failed: ark.number().int().nonnegative(),
	cancelled: ark.number().int().nonnegative().optional(),
	total: ark.number().int().nonnegative(),
});

export const jobProgressSchema = jobProgressCountsSchema
	.extend({
		itemized: ark.boolean().optional(),
		importWork: importWorkProgressSchema
			.optional()
			.describe("Work counts and overall progress for an active import."),
	})
	.nullable();

/**
 * Public job representation. Raw payload/result JSON is deliberately omitted
 * because job payloads may contain local paths or other implementation data.
 */
export const jobDtoSchema = ark.object({
	id: ark.uuid(),
	type: ark.string(),
	mediaSourceId: ark.uuid().nullable(),
	status: jobStatusSchema,
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
	parentId: ark.uuid().nullable(),
	error: ark.string().nullable(),
	cancelRequestedAt: ark.coerce.date().nullable(),
	cancelledAt: ark.coerce.date().nullable(),
	attemptCount: ark.number().int().nonnegative(),
	startedAt: ark.coerce.date().nullable(),
	finishedAt: ark.coerce.date().nullable(),
	targetMediaId: ark.uuid().nullable(),
	targetMediaModifiedAt: ark.coerce.date().nullable(),
	progress: jobProgressSchema,
	artifact: ark
		.object({
			fileName: ark.string(),
			contentType: ark.string(),
			size: ark.number().int().nonnegative().nullable(),
		})
		.nullable(),
});
export type JobDto = ark.Output<typeof jobDtoSchema>;

/** Job listing filtered before pagination and counting. Active includes queued and running jobs. */
export const jobListRequestSchema = ark.object({
	status: jobStatusSchema.or(ark.literal("active")).optional(),
	type: ark.string().min(1).optional(),
	limit: ark.number().int().min(1).max(200).default(50),
	offset: ark.number().int().min(0).default(0),
});
export type JobListRequest = ark.Output<typeof jobListRequestSchema>;

export const jobListResponseSchema = ark.object({
	items: ark.array(jobDtoSchema),
	total: ark.number().int().nonnegative(),
});
export type JobListResponse = ark.Output<typeof jobListResponseSchema>;

export const jobIdRequestSchema = ark.object({
	id: ark.uuid(),
});
export const retryJobRequestSchema = jobIdRequestSchema.extend({
	replacementUploadId: ark.uuid().optional(),
});
export type JobIdRequest = ark.Output<typeof jobIdRequestSchema>;

/** Export format and whether image files should be included. */
export const sourceExportJobPayloadSchema = ark.object({
	mode: ark.enum(["ndjson", "tar"]),
	includeImages: ark.boolean(),
});
export type SourceExportJobPayload = ark.Output<
	typeof sourceExportJobPayloadSchema
>;

/** Restore format and server-side path to the input archive or dump. */
export const sourceRestoreJobPayloadSchema = ark.object({
	mode: ark.enum(["ndjson", "tar"]),
	inputPath: ark.string().min(1),
});
export type SourceRestoreJobPayload = ark.Output<
	typeof sourceRestoreJobPayloadSchema
>;

export const batchTargetsInputSchema = jobIdRequestSchema.extend({
	limit: ark.number().int().min(1).max(200).default(25),
	offset: ark.number().int().nonnegative().default(0),
});

export const importStageTypeSchema = ark.enum([
	"downloadImage",
	"import_upload",
	"import_register",
	"processMedia",
	"auto_tagging",
	"extract_embedding_vector",
	"extract_ccip_vector",
]);

const importStageProgressSchema = jobProgressCountsSchema.extend({
	type: importStageTypeSchema,
	pending: ark.number().int().nonnegative(),
	running: ark.number().int().nonnegative(),
	cancelled: ark.number().int().nonnegative(),
});

export const batchTargetsSchema = ark.object({
	items: ark.array(
		ark.object({
			label: ark.string(),
			mediaId: ark.uuid().nullable(),
			mediaSourceId: ark.uuid().nullable(),
			mediaModifiedAt: ark.coerce.date().nullable(),
			status: jobStatusSchema.nullable(),
			skipped: ark.boolean(),
			stage: ark.string().nullable(),
			uploadReservationId: ark.uuid().nullish(),
		}),
	),
	total: ark.number().int().nonnegative(),
	stages: ark
		.array(importStageProgressSchema)
		.optional()
		.describe(
			"Counts of scheduled work across the entire import batch, independent of target pagination.",
		),
});
export type BatchTargets = ark.Output<typeof batchTargetsSchema>;
