import { type } from "arktype";
import { finishAiBatch } from "./ai-batch-completion";
import { bindJsonb } from "../jsonb";
import {
	activeClaim,
	publicationSettled,
	JobOutputError,
	jobClock,
	releaseLease,
} from "./job-lease";
import {
	AUTO_RETRY_TYPES,
	CONFIG_RETRY_TICKET_TYPES,
	MAX_JOB_RETRIES,
	readImportBatch,
	type RunCompletion,
	type PublicationQueue,
	type Job,
	jobTerminalStatusSchema,
	isBatchParentJobType,
} from "@solid-imager/core/jobs";
import { batchParentPayloadSchema } from "@solid-imager/core/tagging";
import { isRecord } from "@solid-imager/core/utils";
import { and, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { lockBatchAdmissions, settleImportTarget } from "./import-batch";
import { activeRuns as jobs } from "../run-storage";
import { normalizedPayloadExpression } from "./job-payload";
import type { DrizzleExecutor } from "../types";
import { PARENT_CONTEXT } from "./run-mapper";
import { createBatchRuns, finishBatchWith } from "./batch-progress";
import { createRunAdmission } from "./run-admission";
import { createRunControl } from "./run-control";

/** Failures before a handler reports progress still consume their batch items.
 * A retry replaces an older contribution. A dispatcher owns no items itself. */
function failedItemProgress(
	parent: unknown,
	child: Pick<Job, "type" | "payload">,
	attempt: number,
) {
	if (
		child.type === "bulk_tagging_dispatch" ||
		child.type === "batch_ccip_dispatch"
	)
		return;
	const progress = batchParentPayloadSchema(parent);
	if (progress instanceof type.errors) return;
	const data = isRecord(child.payload) ? child.payload : {};
	const previous = isRecord(data.batchOutcome) ? data.batchOutcome : {};
	if (previous.attempt === attempt) return;
	const count =
		child.type === "extract_ccip_vector" &&
		Array.isArray(data.mediaIds) &&
		!("mediaId" in data)
			? Math.max(1, data.mediaIds.length)
			: 1;
	const oldCount = (value: unknown) =>
		typeof value === "number" &&
		Number.isSafeInteger(value) &&
		value >= 0 &&
		value <= count
			? value
			: 0;
	const processed = Math.max(
		0,
		progress.processed - oldCount(previous.processed),
	);
	const failed =
		Math.max(0, progress.failed - oldCount(previous.failed)) + count;
	return {
		processed,
		failed:
			progress.total === 0
				? failed
				: Math.min(Math.max(0, progress.total - processed), failed),
	};
}

export function createRunCompletion(db: () => DrizzleExecutor): RunCompletion {
	const service: RunCompletion = {
		finishAiBatch: (items) =>
			finishAiBatch(db(), items, createPublicationQueue),
		async finishAttempt(id, attemptCount, outcome, claimToken, output) {
			const lostClaim = new Error("Claim lost during output");
			try {
				// The row lock taken by this UPDATE orders a concurrent cancellation
				// against completion. A cancelled current attempt always becomes terminal.
				return await db().transaction(async (tx) => {
					// Cancellation locks the batch before touching work rows. A finisher
					// that admits children must take the shared lock in the same order,
					// before activeClaim can acquire a row lock (including retry checks).
					if (output?.write) {
						const [work] = await tx
							.select({ parentId: jobs.parentId, payload: jobs.payload })
							.from(jobs)
							.where(
								and(
									eq(jobs.id, id),
									isNotNull(jobs.parentId),
									eq(jobs.type, "processMedia"),
								),
							);
						const batch = work && readImportBatch(work);
						if (batch) await lockBatchAdmissions(tx, batch.importBatchId);
					}
					// Equal jitter: half the exponential window is guaranteed, the rest is
					// randomized in PostgreSQL. Neither the deadline nor the budget trusts a worker clock.
					if (outcome.status === "failed" && outcome.retryable) {
						const [scheduled] = await tx
							.update(jobs)
							.set({
								...releaseLease,
								status: "pending",
								startedAt: null,
								finishedAt: null,
								result: null,
								error: null,
								retryCount: sql`${jobs.retryCount} + 1`,
								availableAt: sql`clock_timestamp() + interval '5 seconds' * power(2::float8, ${jobs.retryCount}) * (1 + random())`,
								updatedAt: jobClock,
							})
							.where(
								and(
									eq(jobs.id, id),
									eq(jobs.status, "in_progress"),
									eq(jobs.attemptCount, attemptCount),
									activeClaim(claimToken),
									publicationSettled,
									isNull(jobs.cancelRequestedAt),
									outcome.beforeStart
										? undefined
										: inArray(jobs.type, [
												...AUTO_RETRY_TYPES,
												...(output?.media ? CONFIG_RETRY_TICKET_TYPES : []),
											]),
									lt(jobs.retryCount, MAX_JOB_RETRIES),
								),
							)
							.returning({ id: jobs.id });
						if (scheduled) {
							await output?.media?.settle(tx, "pending", outcome.error);
							return "pending";
						}
						// A racing cancellation or exhausted budget still needs a terminal CAS.
					}
					if (output && outcome.status !== "cancelled") {
						const [owner] = await tx
							.select({
								parentId: jobs.parentId,
								cancel: jobs.cancelRequestedAt,
							})
							.from(jobs)
							.where(
								and(
									eq(jobs.id, id),
									eq(jobs.status, "in_progress"),
									eq(jobs.attemptCount, attemptCount),
									activeClaim(claimToken),
									publicationSettled,
								),
							)
							.for("update");
						if (!owner) return null;
						if (!owner.cancel) {
							// A terminal partial CCIP failure keeps only its successful members.
							if (
								output.write &&
								(outcome.status === "completed" ||
									(output.progress?.processed ?? 0) > 0)
							) {
								try {
									await output.write(tx, createPublicationQueue(tx));
								} catch (error) {
									throw new JobOutputError(error);
								}
							}
							// A CCIP member can become stale between inference and commit.
							if (outcome.status === "completed" && output.progress?.failed)
								outcome = {
									status: "failed",
									error: "Media changed during vector extraction",
								};
							if (owner.parentId && output.progress) {
								const { processed, failed } = output.progress;
								await createBatchRuns(() => tx).recordBatchChildOutcome(
									owner.parentId,
									id,
									attemptCount,
									processed,
									failed,
									claimToken,
								);
							}
						}
					}
					const cancel = sql`${jobs.cancelRequestedAt} IS NOT NULL OR ${outcome.status === "cancelled"}`;
					const [finished] = await tx
						.update(jobs)
						.set({
							...releaseLease,
							status: sql`(CASE WHEN ${cancel} THEN 'cancelled' ELSE ${outcome.status} END)::job_status`,
							// Bind text first so Bun.SQL does not encode serialized JSON again.
							result:
								outcome.status === "completed"
									? sql`CASE WHEN ${cancel} THEN NULL ELSE ${bindJsonb(outcome.result ?? null)} END`
									: null,
							error:
								outcome.status === "failed"
									? sql`CASE WHEN ${cancel} THEN NULL ELSE ${outcome.error} END`
									: null,
							cancelledAt: sql`CASE WHEN ${cancel} THEN ${jobClock} ELSE NULL END`,
							cancelRequestedAt: sql`CASE WHEN ${cancel} THEN COALESCE(${jobs.cancelRequestedAt}, ${jobClock}) ELSE NULL END`,
							finishedAt: jobClock,
							updatedAt: jobClock,
							artifactPath: sql`CASE WHEN ${cancel} THEN NULL ELSE ${jobs.artifactPath} END`,
							artifactFileName: sql`CASE WHEN ${cancel} THEN NULL ELSE ${jobs.artifactFileName} END`,
							artifactContentType: sql`CASE WHEN ${cancel} THEN NULL ELSE ${jobs.artifactContentType} END`,
							artifactSize: sql`CASE WHEN ${cancel} THEN NULL ELSE ${jobs.artifactSize} END`,
							artifactExpiresAt: sql`CASE WHEN ${cancel} THEN NULL ELSE ${jobs.artifactExpiresAt} END`,
						})
						.where(
							and(
								eq(jobs.id, id),
								eq(jobs.status, "in_progress"),
								eq(jobs.attemptCount, attemptCount),
								activeClaim(claimToken),
								publicationSettled,
							),
						)
						.returning({
							...PARENT_CONTEXT,
							status: jobs.status,
							type: jobs.type,
						});
					// The lease may expire while waiting on an output row. Roll back
					// every write, including batch progress, when the final CAS fails.
					if (!finished) {
						if (output) throw lostClaim;
						return null;
					}
					await output?.media?.settle(
						tx,
						finished.status,
						finished.status === "failed" && outcome.status === "failed"
							? outcome.error
							: undefined,
					);
					// Serialize sibling commits before taking a fresh snapshot of open
					// children. Recover damaged import context from the stored parent link.
					const [parent] = finished.parentId
						? await tx
								.select({
									id: jobs.id,
									type: jobs.type,
									parentId: jobs.parentId,
									progress: sql`CASE WHEN ${finished.status === "failed"} THEN ${normalizedPayloadExpression()} END`,
								})
								.from(jobs)
								.where(eq(jobs.id, finished.parentId))
								.for("update")
						: [];
					const importBatch =
						parent?.type === "import_batch_target" && parent.parentId
							? { importBatchId: parent.parentId, importTargetId: parent.id }
							: undefined;
					if (importBatch) {
						if (
							finished.type === "import_upload" &&
							finished.status === "completed" &&
							outcome.status === "completed" &&
							outcome.result &&
							typeof outcome.result === "object" &&
							"skipped" in outcome.result &&
							outcome.result.skipped === true
						) {
							await tx
								.update(jobs)
								.set({
									payload: sql`${normalizedPayloadExpression()} || '{"skipped":true}'::jsonb`,
								})
								.where(eq(jobs.id, importBatch.importTargetId));
						}
						await settleImportTarget(tx, importBatch);
						return jobTerminalStatusSchema.assert(finished.status);
					}
					if (parent && isBatchParentJobType(parent.type)) {
						if (finished.status === "failed") {
							const progress = failedItemProgress(
								parent.progress,
								finished,
								attemptCount,
							);
							if (progress)
								await tx
									.update(jobs)
									.set({
										payload: sql`${normalizedPayloadExpression()} || ${bindJsonb(progress)}`,
										updatedAt: jobClock,
									})
									.where(
										and(eq(jobs.id, parent.id), eq(jobs.status, "in_progress")),
									);
						}
						await finishBatchWith(tx, parent.id);
					}
					return jobTerminalStatusSchema.assert(finished.status);
				});
			} catch (error) {
				if (error === lostClaim) return null;
				throw error;
			}
		},
	};
	return service;
}

export function createPublicationQueue(tx: DrizzleExecutor): PublicationQueue {
	const db = () => tx;
	const admission = createRunAdmission(db);
	const batch = createBatchRuns(db);
	const control = createRunControl(db);
	return {
		create: (job) => admission.create(job),
		createIfUnique: (job, owner) => admission.createIfUnique(job, owner),
		setBatchTotal: (id, total) => batch.setBatchTotal(id, total),
		setArtifact: (...args) => control.setArtifact(...args),
	};
}
