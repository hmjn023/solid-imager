import {
	hasBatchTargetHistory,
	canResumeCancelledItems,
	type BatchRuns,
} from "@solid-imager/core/jobs";

import { and, eq, sql } from "drizzle-orm";
import { lockBatchAdmissions } from "./import-batch";
import { activeRuns as jobs } from "../run-storage";
import { normalizedPayloadExpression } from "./job-payload";
import type { DrizzleExecutor } from "../types";
import { mapJob } from "./run-mapper";

export function createBatchRuns(db: () => DrizzleExecutor): BatchRuns {
	const service: BatchRuns = {
		async retryFailedBatch(id, replacementUploadId) {
			return db().transaction(async (tx) => {
				await lockBatchAdmissions(tx, id, true);
				const [parent] = await tx
					.select()
					.from(jobs)
					.where(eq(jobs.id, id))
					.for("update");
				if (
					!parent ||
					!hasBatchTargetHistory(parent.type, parent.payload) ||
					(parent.status !== "failed" && parent.status !== "cancelled")
				)
					return null;
				if (replacementUploadId) {
					const [failedUpload] = await tx
						.select({ id: jobs.id })
						.from(jobs)
						.where(
							and(
								eq(jobs.id, replacementUploadId),
								eq(jobs.type, "import_upload"),
								eq(jobs.status, "failed"),
								sql`EXISTS (SELECT 1 FROM active_runs target WHERE target.id=active_runs.parent_id AND target.type='import_batch_target' AND target.parent_id=${id} AND target.status='failed')`,
							),
						);
					if (!failedUpload) return null;
				}
				// Keep successful later stages and attempts. Only the next claim advances
				// attempt_count, so a late outcome from the old attempt cannot win.
				const payload = normalizedPayloadExpression();
				const workPayload = normalizedPayloadExpression(sql`w.payload`);
				// The upload checkpoint itself may have been double-encoded by Bun.SQL.
				const upload = normalizedPayloadExpression(
					sql`(${workPayload}->'uploadInput')`,
				);
				await tx.execute(sql`
					WITH reopened_work AS (
						UPDATE active_runs w SET status='pending',available_at=NULL,retry_count=0,claim_token=NULL,lease_expires_at=NULL,error=NULL,result=NULL,started_at=NULL,finished_at=NULL,
							cancel_requested_at=NULL,cancelled_at=NULL,updated_at=now(),
							payload=CASE WHEN w.type IN ('import_upload','import_register')
								THEN ${workPayload} || jsonb_build_object('retrySubmission',true,'awaitingFile',
									w.type='import_upload' AND (w.id IS NOT DISTINCT FROM ${replacementUploadId ?? null}::uuid OR coalesce((${upload}->>'expiresAt')::bigint,0) <= extract(epoch from now())*1000))
								ELSE w.payload END
						FROM active_runs target WHERE target.parent_id=${id}::uuid AND target.type='import_batch_target'
						  AND w.parent_id=target.id AND ((target.status='failed' AND w.status='failed')
 OR (${canResumeCancelledItems(parent.type, parent.payload)} AND target.status='cancelled' AND w.status='cancelled'))
						RETURNING w.parent_id,target.status as prior_status
					), reopened_targets AS (
						UPDATE active_runs SET status='in_progress',finished_at=NULL,cancelled_at=NULL,updated_at=now(),error=NULL
						WHERE id IN (SELECT parent_id FROM reopened_work) RETURNING 1
					), delta AS (SELECT count(distinct parent_id)::int n,count(distinct parent_id) filter(where prior_status='cancelled')::int cancelled FROM reopened_work)
					UPDATE active_runs SET status='in_progress', error=NULL,finished_at=NULL,cancel_requested_at=NULL,cancelled_at=NULL,updated_at=now(),
						payload=${payload} || jsonb_build_object('failed',(${payload}->>'failed')::int - delta.n + delta.cancelled) || case when delta.cancelled>0 then jsonb_build_object('cancelled',(${payload}->>'cancelled')::int-delta.cancelled) else '{}'::jsonb end
					FROM delta WHERE id=${id}::uuid AND delta.n>0`);
				const [reopened] = await tx
					.select()
					.from(jobs)
					.where(and(eq(jobs.id, id), eq(jobs.status, "in_progress")));
				return reopened ? mapJob(reopened) : null;
			});
		},
	};
	return service;
}
