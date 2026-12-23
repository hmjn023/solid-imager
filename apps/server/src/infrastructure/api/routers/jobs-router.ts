import { retryStandaloneRun } from "@solid-imager/db";
import { stat } from "node:fs/promises";
import {
	isJobTransferPath,
	JobArtifactTtlMs,
} from "~/infrastructure/services/job-transfer-storage";
import { jobListOrder } from "./job-list-order";
import {
	listBatchTargets,
	listImportWorkProgress,
} from "~/infrastructure/services/job-batch-targets";
import { implement, ORPCError } from "@orpc/server";
import type { ResponseHeadersHandlerPluginContext } from "@orpc/server/plugins";
import { jobsContract } from "@solid-imager/core/contract";
import {
	canCancelJobType,
	canDeleteJob,
	sourceRestoreJobPayloadSchema,
	hasBatchTargetHistory,
	canRetryJob,
	batchParentJobTypes,
	type JobListRequest,
	jobStatusSchema,
	readImportBatch,
	type Job,
	type ImportWorkProgress,
} from "@solid-imager/core/jobs";
import type { JobEvent } from "@solid-imager/core/events";
import { and, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
	createJobArtifactHeaders,
	resolveJobArtifact,
} from "~/infrastructure/api/job-artifact";
import { db } from "~/infrastructure/db";
import { jobBadgeCache } from "~/infrastructure/services/library-read-cache";
import { activeRuns } from "@solid-imager/db";
import { listedJobs as jobs, addressableJobs } from "./job-history";

import { RealtimeEventBus } from "~/infrastructure/events/realtime-event-bus";
import { notifyJob } from "~/infrastructure/events/state-notifications";
import {
	clearBatchProgress,
	notifyBatchState,
} from "~/infrastructure/events/batch-state";
import {
	JobRepository,
	MediaRepository,
} from "~/infrastructure/db/repositories";

const PublicJobFailureMessage = "Job failed";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonNegativeInteger(value: unknown): number | undefined {
	return typeof value === "number" && Number.isInteger(value) && value >= 0
		? value
		: undefined;
}

function readTargetMediaId(payload: unknown): string | null {
	if (!isRecord(payload)) {
		return null;
	}
	const result = z.uuid().safeParse(payload.mediaId);
	return result.success ? result.data : null;
}

/** Reads batch counters from an object or a legacy JSON string. Returns null when the payload has no usable progress counts. */
function readProgress(payload: unknown) {
	if (typeof payload === "string") {
		try {
			payload = JSON.parse(payload);
		} catch {
			return null;
		}
	}
	if (!isRecord(payload)) {
		return null;
	}
	const processed = readNonNegativeInteger(payload.processed);
	const total = readNonNegativeInteger(payload.total);
	if (processed === undefined || total === undefined) {
		return null;
	}
	return {
		processed,
		...(payload.itemized === true && { itemized: true }),
		failed: readNonNegativeInteger(payload.failed) ?? 0,
		...(payload.cancelled !== undefined && {
			cancelled: readNonNegativeInteger(payload.cancelled) ?? 0,
		}),
		total,
	};
}

async function findTargetMediaModifiedAt(
	job: Pick<Job, "payload">,
): Promise<Date | null> {
	const targetMediaId = readTargetMediaId(job.payload);
	if (!targetMediaId) return null;

	const media = await MediaRepository.findById(targetMediaId);
	return media?.modifiedAt ?? null;
}

async function findTargetMediaModifiedAtById(
	jobs: ReadonlyArray<Pick<Job, "payload">>,
): Promise<ReadonlyMap<string, Date>> {
	const targetMediaIds = [
		...new Set(
			jobs.flatMap((job) => {
				const targetMediaId = readTargetMediaId(job.payload);
				return targetMediaId ? [targetMediaId] : [];
			}),
		),
	];
	if (targetMediaIds.length === 0) return new Map<string, Date>();

	const media = await MediaRepository.findByIds(targetMediaIds);
	return new Map(media.map((item) => [item.id, item.modifiedAt]));
}

function getTargetMediaModifiedAt(
	job: Pick<Job, "payload">,
	targetMediaModifiedAtById: ReadonlyMap<string, Date>,
): Date | null {
	const targetMediaId = readTargetMediaId(job.payload);
	return targetMediaId
		? (targetMediaModifiedAtById.get(targetMediaId) ?? null)
		: null;
}

function isActiveImport(job: Job) {
	return job.type === "import_batch_parent" && job.status === "in_progress";
}

export function toJobDto(
	job: Job,
	targetMediaModifiedAt: Date | null = null,
	importWork?: ImportWorkProgress,
) {
	const progress = readProgress(job.payload);
	return {
		id: job.id,
		type: job.type,
		mediaSourceId: job.mediaSourceId,
		status: jobStatusSchema.parse(job.status),
		createdAt: job.createdAt,
		updatedAt: job.updatedAt,
		parentId: job.parentId,
		error: job.error === null ? null : PublicJobFailureMessage,
		cancelRequestedAt: job.cancelRequestedAt ?? null,
		cancelledAt: job.cancelledAt ?? null,
		attemptCount: job.attemptCount ?? 0,
		startedAt: job.startedAt ?? null,
		finishedAt: job.finishedAt ?? null,
		targetMediaId: readTargetMediaId(job.payload),
		targetMediaModifiedAt,
		progress: progress && { ...progress, ...(importWork && { importWork }) },
		artifact:
			job.status === "completed" &&
			job.artifactPath &&
			job.artifactFileName &&
			job.artifactContentType
				? {
						fileName: job.artifactFileName,
						contentType: job.artifactContentType,
						size: job.artifactSize ?? null,
					}
				: null,
	};
}

function jobWhere(input: Pick<JobListRequest, "status" | "type"> = {}) {
	return and(
		ne(jobs.type, "import_batch_target"),
		sql`${jobs.payload}->>'importBatchId' IS NULL`,
		// Approval receipts retain their audit history, but the batch represents them in Jobs.
		sql`(${jobs.type} <> 'import_request' OR ${jobs.result}->>'batchId' IS NULL)`,
		input.status === "active"
			? inArray(jobs.status, ["pending", "in_progress"])
			: input.status
				? eq(jobs.status, input.status)
				: undefined,
		input.type ? eq(jobs.type, input.type) : undefined,
	);
}

async function findAddressableJob(id: string) {
	const [job] = await db
		.select()
		.from(addressableJobs)
		.where(eq(addressableJobs.id, id));
	return job;
}

const os =
	implement(jobsContract).$context<ResponseHeadersHandlerPluginContext>();

export const jobsRouter = os.router({
	processingSummary: os.processingSummary.handler(async () =>
		(await import("../../services/media-state-service")).processingSummary(),
	),
	processing: os.processing.handler(async ({ input }) =>
		(await import("../../services/media-state-service")).listProcessing(input),
	),
	retryProcessing: os.retryProcessing.handler(async ({ input }) =>
		(await import("../../services/media-state-service")).retryProcessing(input),
	),
	types: os.types.handler(async () => {
		const rows = await db
			.selectDistinct({ type: jobs.type })
			.from(jobs)
			.where(jobWhere())
			.orderBy(jobs.type);
		return rows.map((row) => row.type);
	}),
	targets: os.targets.handler(({ input }) => listBatchTargets(input)),
	activeBatches: os.activeBatches.handler(async () => {
		const rows = await db
			.select()
			.from(activeRuns)
			.where(
				and(
					inArray(activeRuns.type, [
						...batchParentJobTypes.filter(
							(type) => type !== "import_batch_parent",
						),
						"extract_embedding_batch",
					]),
					inArray(activeRuns.status, ["pending", "in_progress"]),
				),
			)
			.orderBy(desc(activeRuns.createdAt), desc(activeRuns.id));
		return rows.map((job) => toJobDto(job, null));
	}),
	badge: os.badge.handler(() =>
		jobBadgeCache.read("jobs", async () => {
			const [counts] = await db
				.select({
					active:
						sql<number>`count(*) filter (where ${jobs.status} in ('pending', 'in_progress'))`.mapWith(
							Number,
						),
					failed:
						sql<number>`count(*) filter (where ${jobs.status} = 'failed')`.mapWith(
							Number,
						),
				})
				.from(jobs)
				.where(
					and(
						jobWhere(),
						inArray(jobs.status, ["pending", "in_progress", "failed"]),
					),
				);
			return counts;
		}),
	),
	list: os.list.handler(async ({ input }) => {
		const where = jobWhere(input);
		const [rows, totalRows] = await Promise.all([
			db
				.select()
				.from(jobs)
				.where(where)
				.orderBy(...jobListOrder())
				.limit(input.limit)
				.offset(input.offset),
			db.select({ total: count() }).from(jobs).where(where),
		]);

		const [targetMediaModifiedAtById, importWork] = await Promise.all([
			findTargetMediaModifiedAtById(rows),
			listImportWorkProgress(rows.filter(isActiveImport).map((job) => job.id)),
		]);

		return {
			items: rows.map((job) =>
				toJobDto(
					job,
					getTargetMediaModifiedAt(job, targetMediaModifiedAtById),
					importWork.get(job.id),
				),
			),
			total: Number(totalRows[0]?.total ?? 0),
		};
	}),

	get: os.get.handler(async ({ input }) => {
		const job = await findAddressableJob(input.id);
		if (!job) {
			throw new ORPCError("NOT_FOUND", { message: "Job not found" });
		}
		const [modifiedAt, importWork] = await Promise.all([
			findTargetMediaModifiedAt(job),
			listImportWorkProgress(isActiveImport(job) ? [job.id] : []),
		]);
		return toJobDto(job, modifiedAt, importWork.get(job.id));
	}),

	downloadArtifact: os.downloadArtifact.handler(async ({ input, context }) => {
		const artifact = await resolveJobArtifact(input.id);
		if (!artifact) {
			throw new ORPCError("NOT_FOUND", {
				message: "Artifact not found",
			});
		}

		for (const [name, value] of new Headers(
			createJobArtifactHeaders(artifact),
		)) {
			context.resHeaders?.set(name, value);
		}
		return artifact.stream;
	}),

	retry: os.retry.handler(async ({ input }) => {
		const current = await JobRepository.findById(input.id);
		if (current && hasBatchTargetHistory(current.type, current.payload)) {
			const parent = await JobRepository.retryFailedBatch(
				input.id,
				input.replacementUploadId,
			);
			if (!parent)
				throw new ORPCError("BAD_REQUEST", {
					message: "No failed target stages to retry",
				});
			notifyJob("job-retried", {
				jobId: parent.id,
				message: "Failed target stages queued for retry",
			});
			return toJobDto(parent);
		}
		if (input.replacementUploadId || (current && !canRetryJob(current))) {
			throw new ORPCError("BAD_REQUEST", {
				message: "No independently retryable work for this job",
			});
		}
		if (current?.type === "source_restore") {
			const data = sourceRestoreJobPayloadSchema.safeParse(current.payload);
			const file =
				data.success && isJobTransferPath(current.id, data.data.inputPath)
					? await stat(data.data.inputPath).catch(() => null)
					: null;
			if (!file?.isFile() || file.mtimeMs + JobArtifactTtlMs <= Date.now())
				throw new ORPCError("BAD_REQUEST", {
					message: "Restore input expired or missing. Submit a new restore.",
				});
		}
		if (!current)
			throw new ORPCError("NOT_FOUND", { message: "Job not found" });
		const retry = await retryStandaloneRun(db, current);
		if (retry.status === "conflict")
			throw new ORPCError("CONFLICT", {
				message: "Equivalent media work is already active",
			});
		if (retry.status === "stale")
			throw new ORPCError("CONFLICT", {
				message: "Job or media changed. Start a new request.",
			});
		if (retry.status === "missing")
			throw new ORPCError("NOT_FOUND", { message: "Job not found" });
		if (retry.status === "invalid")
			throw new ORPCError("BAD_REQUEST", {
				message: "Only failed jobs can be retried",
			});
		const requeued = retry.job;
		notifyJob("job-retried", {
			jobId: requeued.id,
			message: "Job queued for retry",
		});
		return toJobDto(requeued, await findTargetMediaModifiedAt(requeued));
	}),

	delete: os.delete.handler(async ({ input }) => {
		await db.transaction(async (tx) => {
			const [job] = await tx
				.select()
				.from(activeRuns)
				.where(eq(activeRuns.id, input.id))
				.for("update");
			if (!job) throw new ORPCError("NOT_FOUND", { message: "Job not found" });
			if (!canDeleteJob(job)) {
				throw new ORPCError("BAD_REQUEST", {
					message: "Only finished top-level runs can be deleted",
				});
			}
			// Deleting a parent cascades through targets and their worker runs.
			const noActiveDescendants = sql`not exists (
				with recursive descendants(id, status) as (
					select id, status from active_runs where parent_id = ${input.id}
					union
					select child.id, child.status from active_runs child
					join descendants parent on child.parent_id = parent.id
				)
				select 1 from descendants where status in ('pending', 'in_progress')
			)`;
			const [deleted] = await tx
				.delete(activeRuns)
				.where(and(eq(activeRuns.id, input.id), noActiveDescendants))
				.returning({ id: activeRuns.id });
			if (!deleted)
				throw new ORPCError("CONFLICT", {
					message: "Job still has active work",
				});
		});
		jobBadgeCache.clear();
		return input;
	}),
	cancel: os.cancel.handler(async ({ input }) => {
		const run = await JobRepository.findById(input.id);
		const job = run ?? (await findAddressableJob(input.id));
		if (!job) {
			throw new ORPCError("NOT_FOUND", { message: "Job not found" });
		}
		if (job.status !== "pending" && job.status !== "in_progress") {
			throw new ORPCError("BAD_REQUEST", {
				message: "Only pending or in-progress jobs can be cancelled",
			});
		}
		if (!canCancelJobType(job.type, job.payload)) {
			throw new ORPCError("BAD_REQUEST", {
				message: "Batch parent jobs cannot be cancelled",
			});
		}

		if (!run && job.type === "import_request") {
			// Receipt cancellation serializes with approval on the authoritative store.
			const { cancelImportRequestsAndNotify } =
				await import("../../services/import-queue-service");
			const [receiptId] = await cancelImportRequestsAndNotify([input.id]);
			if (!receiptId)
				throw new ORPCError("CONFLICT", {
					message: "Import request is no longer pending",
				});
			const now = new Date();
			notifyJob("job-cancelled", {
				jobId: receiptId,
				message: "Job cancelled",
			});
			return toJobDto({
				...job,
				status: "cancelled",
				cancelledAt: now,
				finishedAt: now,
				updatedAt: now,
			});
		}

		await JobRepository.requestCancellation(input.id);
		const cancelled = await JobRepository.findById(input.id);
		if (!cancelled) {
			throw new ORPCError("NOT_FOUND", { message: "Job not found" });
		}
		if (cancelled.status === "completed" || cancelled.status === "failed") {
			return toJobDto(cancelled, await findTargetMediaModifiedAt(cancelled));
		}
		clearBatchProgress(input.id);
		notifyJob(
			cancelled.status === "cancelled"
				? "job-cancelled"
				: "job-cancellation-requested",
			{
				jobId: input.id,
				message:
					cancelled.status === "in_progress"
						? "Cancellation requested"
						: "Job cancelled",
			},
		);
		if (cancelled.parentId && cancelled.status === "cancelled") {
			await notifyBatchState(
				JobRepository,
				readImportBatch(cancelled)?.importBatchId ?? cancelled.parentId,
			);
		}
		return toJobDto(cancelled, await findTargetMediaModifiedAt(cancelled));
	}),

	events: os.events.handler(async function* ({ input, signal }) {
		const queue: JobEvent[] = [];
		let resolve: (() => void) | null = null;

		const unsubscribe = RealtimeEventBus.subscribeToJobs((event) => {
			queue.push(event);
			resolve?.();
			resolve = null;
		}, input?.replaySince);

		try {
			while (!signal?.aborted) {
				if (queue.length === 0) {
					if (signal?.aborted) {
						break;
					}
					await new Promise<void>((done) => {
						if (signal?.aborted) {
							done();
							return;
						}
						const onAbort = () => {
							done();
						};
						signal?.addEventListener("abort", onAbort, { once: true });
						resolve = () => {
							signal?.removeEventListener("abort", onAbort);
							done();
						};
					});
				}

				while (queue.length > 0) {
					const event = queue.shift();
					if (event) {
						yield event;
					}
				}
			}
		} finally {
			unsubscribe();
		}
	}),
});
