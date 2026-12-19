import { mediaProcessingStates as states } from "../schema";
import { activeClaim, jobClock } from "./job-lease";
import {
	batchParentJobTypes,
	readImportBatch,
	hasBatchTargetHistory,
	type RunControl,
	type Job,
} from "@solid-imager/core/jobs";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { lockBatchAdmissions, settleImportTarget } from "./import-batch";
import { vectorStamp, vectorRevision } from "./vector-write";
import { activeRuns as jobs } from "../run-storage";
import { medias } from "../schema";
import { CCIP_MODEL, CCIP_EMBEDDING_VERSION } from "@solid-imager/core/search";
import { normalizedPayloadExpression } from "./job-payload";
import type { DrizzleExecutor } from "../types";
import { mapJob, PARENT_CONTEXT } from "./run-mapper";

/** A CCIP chunk is one queue row but may contain up to 25 independently queried media. */
export async function findLatestCcipJob(
	database: DrizzleExecutor,
	sourceId: string,
	mediaId: string,
) {
	mediaId = mediaId.toLowerCase();
	const payload = normalizedPayloadExpression();
	const [latest] = await database
		.select({
			id: jobs.id,
			status: jobs.status,
			error: jobs.error,
			updatedAt: jobs.updatedAt,
		})
		.from(jobs)
		.where(
			and(
				eq(jobs.type, "extract_ccip_vector"),
				eq(jobs.mediaSourceId, sourceId),
				sql`(${payload}->>'vectorRevision' IS NULL OR ${payload}->>'vectorRevision' = ${vectorRevision(CCIP_MODEL, CCIP_EMBEDDING_VERSION, "")}::text || (select ${vectorStamp} from ${medias} where ${medias.id}=${mediaId} and ${medias.mediaSourceId}=${sourceId}))`,
				sql`(${payload}->>'mediaId' = ${mediaId} OR ${payload}->'mediaIds' @> jsonb_build_array(${mediaId}::text))`,
			),
		)
		.orderBy(desc(jobs.createdAt), desc(jobs.id))
		.limit(1);
	return latest;
}

export function createRunControl(db: () => DrizzleExecutor): RunControl {
	const service: RunControl = {
		async findById(id: string): Promise<Job | null> {
			const [job] = await db().select().from(jobs).where(eq(jobs.id, id));
			return job ? mapJob(job) : null;
		},

		async requestCancellation(id: string): Promise<void> {
			await db().transaction(async (tx) => {
				const [job] = await tx
					.select({ type: jobs.type, payload: jobs.payload })
					.from(jobs)
					.where(eq(jobs.id, id));
				const cancelPending = async (batch: boolean) => {
					await tx
						.update(states)
						.set({
							status: "failed",
							lastError: "Cancelled",
							availableAt: null,
							updatedAt: jobClock,
						})
						.where(
							and(
								eq(states.status, "pending"),
								batch
									? sql`${states.ticketId} in (select w.id from active_runs w join active_runs target on w.parent_id=target.id where target.parent_id=${id} and w.status='cancelled')`
									: eq(states.ticketId, id),
							),
						);
				};
				if (job && hasBatchTargetHistory(job.type, job.payload)) {
					await lockBatchAdmissions(tx, id, true);
					// Admissions are fenced. A concurrently finishing attempt can still commit
					// until its work row is locked by this update.
					await tx.execute(sql`
						UPDATE active_runs w SET available_at=NULL,cancel_requested_at = coalesce(w.cancel_requested_at,now()),
							status = (CASE WHEN w.status='pending' THEN 'cancelled' ELSE 'in_progress' END)::job_status,
							cancelled_at = CASE WHEN w.status='pending' THEN now() END,
							finished_at = CASE WHEN w.status='pending' THEN now() END, updated_at = now()
						FROM active_runs target
						WHERE target.parent_id=${id}::uuid AND target.type='import_batch_target'
						  AND w.parent_id=target.id AND w.status IN ('pending','in_progress')`);
					await cancelPending(true);
					const payload = normalizedPayloadExpression();
					const done = sql`(${payload}->>'processed')::int + (${payload}->>'failed')::int + coalesce((${payload}->>'cancelled')::int,0) + delta.n >= (${payload}->>'total')::int`;
					await tx.execute(sql`
						WITH cancelled_targets AS (
							UPDATE active_runs target SET status=CASE WHEN EXISTS (SELECT 1 FROM active_runs w WHERE w.parent_id=target.id AND w.status='failed') THEN 'failed'::job_status ELSE 'cancelled'::job_status END,finished_at=now(),updated_at=now(),cancelled_at=now()
							WHERE target.parent_id=${id}::uuid AND target.type='import_batch_target' AND target.status='in_progress'
							  AND NOT EXISTS (SELECT 1 FROM active_runs w WHERE w.parent_id=target.id AND w.status IN ('pending','in_progress'))
							RETURNING target.status
						), delta AS (SELECT count(*)::int n, count(*) FILTER (WHERE status='failed')::int failed FROM cancelled_targets)
						UPDATE active_runs SET cancel_requested_at=coalesce(cancel_requested_at,now()),updated_at=now(),
							payload=(${payload} - 'collecting') || jsonb_build_object('failed',(${payload}->>'failed')::int + delta.failed, 'cancelled',coalesce((${payload}->>'cancelled')::int,0) + delta.n - delta.failed),
							status=CASE WHEN ${done} THEN 'cancelled'::job_status ELSE status END,
							cancelled_at=CASE WHEN ${done} THEN now() END,
							finished_at=CASE WHEN ${done} THEN now() END
						FROM delta WHERE id=${id}::uuid AND status='in_progress'`);
					return;
				}
				const [cancelled] = await tx
					.update(jobs)
					.set({
						availableAt: null,
						status: sql`(CASE WHEN ${jobs.status} = 'pending' THEN 'cancelled' ELSE 'in_progress' END)::job_status`,
						cancelRequestedAt: sql`COALESCE(${jobs.cancelRequestedAt}, NOW())`,
						cancelledAt: sql`CASE WHEN ${jobs.status} = 'pending' THEN NOW() ELSE NULL END`,
						finishedAt: sql`CASE WHEN ${jobs.status} = 'pending' THEN NOW() ELSE NULL END`,
						artifactPath: sql`CASE WHEN ${jobs.status} = 'pending' THEN NULL ELSE ${jobs.artifactPath} END`,
						artifactFileName: sql`CASE WHEN ${jobs.status} = 'pending' THEN NULL ELSE ${jobs.artifactFileName} END`,
						artifactContentType: sql`CASE WHEN ${jobs.status} = 'pending' THEN NULL ELSE ${jobs.artifactContentType} END`,
						artifactSize: sql`CASE WHEN ${jobs.status} = 'pending' THEN NULL ELSE ${jobs.artifactSize} END`,
						artifactExpiresAt: sql`CASE WHEN ${jobs.status} = 'pending' THEN NULL ELSE ${jobs.artifactExpiresAt} END`,
						updatedAt: sql`NOW()`,
					})
					.where(
						and(
							eq(jobs.id, id),
							inArray(jobs.status, ["pending", "in_progress"]),
						),
					)
					.returning({ ...PARENT_CONTEXT, status: jobs.status });
				if (cancelled?.status === "cancelled") await cancelPending(false);
				const importBatch = cancelled && readImportBatch(cancelled);
				if (cancelled?.status === "cancelled" && importBatch) {
					await settleImportTarget(tx, importBatch);
				} else if (cancelled?.status === "cancelled" && cancelled.parentId) {
					await tx
						.update(jobs)
						.set({
							status: "failed",
							error: "A batch job was cancelled",
							finishedAt: sql`NOW()`,
							updatedAt: sql`NOW()`,
						})
						.where(
							and(
								eq(jobs.id, cancelled.parentId),
								eq(jobs.status, "in_progress"),
								inArray(jobs.type, [...batchParentJobTypes]),
							),
						);
				}
			});
		},

		async isCancellationRequested(id: string): Promise<boolean> {
			const [job] = await db()
				.select({
					status: jobs.status,
					cancelRequestedAt: jobs.cancelRequestedAt,
				})
				.from(jobs)
				.where(eq(jobs.id, id));
			return Boolean(
				job && (job.status === "cancelled" || job.cancelRequestedAt !== null),
			);
		},

		async setArtifact(id, artifact, claimToken): Promise<void> {
			const [updated] = await db()
				.update(jobs)
				.set({
					artifactPath: artifact.path,
					artifactFileName: artifact.fileName,
					artifactContentType: artifact.contentType,
					artifactSize: artifact.size,
					artifactExpiresAt: artifact.expiresAt,
					updatedAt: jobClock,
				})
				.where(
					and(
						eq(jobs.id, id),
						eq(jobs.status, "in_progress"),
						activeClaim(claimToken),
						isNull(jobs.cancelRequestedAt),
					),
				)
				.returning({ id: jobs.id });
			if (!updated) throw new Error("Job lease lost");
		},

		async update(
			id: string,
			data: Partial<Job>,
			attempt?: number,
			claimToken?: string | null,
		): Promise<void> {
			const updates: Partial<typeof jobs.$inferInsert> = {};
			if (data.type !== undefined) updates.type = data.type;
			if (data.mediaSourceId !== undefined)
				updates.mediaSourceId = data.mediaSourceId;
			if (data.status !== undefined) updates.status = data.status;
			if (data.payload !== undefined) updates.payload = data.payload;
			if (data.result !== undefined) updates.result = data.result;
			if (data.error !== undefined) updates.error = data.error;
			if (data.parentId !== undefined) updates.parentId = data.parentId;
			if (data.cancelRequestedAt !== undefined)
				updates.cancelRequestedAt = data.cancelRequestedAt;
			if (data.cancelledAt !== undefined)
				updates.cancelledAt = data.cancelledAt;
			if (data.attemptCount !== undefined)
				updates.attemptCount = data.attemptCount;
			if (data.startedAt !== undefined) updates.startedAt = data.startedAt;
			if (data.finishedAt !== undefined) updates.finishedAt = data.finishedAt;
			if (data.artifactPath !== undefined)
				updates.artifactPath = data.artifactPath;
			if (data.artifactFileName !== undefined)
				updates.artifactFileName = data.artifactFileName;
			if (data.artifactContentType !== undefined)
				updates.artifactContentType = data.artifactContentType;
			if (data.artifactSize !== undefined)
				updates.artifactSize = data.artifactSize;
			if (data.artifactExpiresAt !== undefined)
				updates.artifactExpiresAt = data.artifactExpiresAt;

			const [changed] = await db()
				.update(jobs)
				.set({ ...updates, updatedAt: jobClock })
				.where(
					and(
						eq(jobs.id, id),
						attempt === undefined
							? isNull(jobs.claimToken)
							: and(
									eq(jobs.status, "in_progress"),
									eq(jobs.attemptCount, attempt),
									activeClaim(claimToken),
									isNull(jobs.cancelRequestedAt),
								),
					),
				)
				.returning({ id: jobs.id });
			if (!changed) throw new Error("Job no longer available for update");
		},
	};
	return service;
}
