import { type } from "arktype";
import { activeClaim, newLease } from "./job-lease";
import {
	batchParentJobTypes,
	hasBatchTargetHistory,
	canResumeCancelledItems,
	type BatchProgress,
	type BatchRuns,
	jobTerminalStatusSchema,
	isBatchParentJobType,
} from "@solid-imager/core/jobs";
import { batchParentPayloadSchema } from "@solid-imager/core/tagging";
import { and, eq, inArray, sql } from "drizzle-orm";
import { lockBatchAdmissions } from "./import-batch";
import { activeRuns as jobs } from "../run-storage";
import { normalizedPayloadExpression } from "./job-payload";
import type { DrizzleExecutor } from "../types";
import { mapJob, extractRows, parseJsonColumn } from "./run-mapper";

/** Uses the caller's transaction so the final child and its aggregate commit together. */
export async function finishBatchWith(
	executor: Pick<DrizzleExecutor, "update">,
	id: string,
) {
	const payload = normalizedPayloadExpression();
	// A failed dispatcher can leave undispatched items. Only fill that
	// remainder after all children have settled.
	const failedChild = sql`EXISTS (SELECT 1 FROM active_runs child WHERE child.parent_id = ${jobs.id} AND child.status IN ('failed','cancelled'))`;
	const failedDispatch = sql`EXISTS (SELECT 1 FROM active_runs child WHERE child.parent_id = ${jobs.id} AND child.status='failed' AND child.type IN ('bulk_tagging_dispatch','batch_ccip_dispatch'))`;
	const [finished] = await executor
		.update(jobs)
		.set({
			payload: sql`CASE WHEN ${failedDispatch} THEN ${payload} || jsonb_build_object('failed', greatest(0,coalesce((${payload}->>'total')::int,0)-coalesce((${payload}->>'processed')::int,0))) ELSE ${jobs.payload} END`,
			status: sql`(CASE WHEN ${failedChild} OR COALESCE((${payload}->>'failed')::int,0) > 0 THEN 'failed' ELSE 'completed' END)::job_status`,
			finishedAt: sql`NOW()`,
			updatedAt: sql`NOW()`,
		})
		.where(
			and(
				eq(jobs.id, id),
				eq(jobs.status, "in_progress"),
				inArray(jobs.type, [...batchParentJobTypes]),
				sql`(${failedChild} OR COALESCE((${payload}->>'processed')::int,0) + COALESCE((${payload}->>'failed')::int,0) >= COALESCE((${payload}->>'total')::int,0))`,
				sql`NOT EXISTS (SELECT 1 FROM active_runs child WHERE child.parent_id = ${jobs.id} AND child.status IN ('pending', 'in_progress'))`,
			),
		)
		.returning({ status: jobs.status });
	return finished ? jobTerminalStatusSchema.assert(finished.status) : null;
}

async function incrementBatchCount(
	getExecutor: () => DrizzleExecutor,
	id: string,
	field: "processed" | "failed",
	progressKey?: string,
	amount = 1,
): Promise<BatchProgress | null> {
	if (!Number.isInteger(amount) || amount < 1) {
		throw new Error("Batch progress amount must be a positive integer");
	}
	const normalizedPayload = normalizedPayloadExpression();
	const executor = getExecutor();
	const resultMarker =
		field === "processed" ? "parentProcessed" : "parentFailed";
	const otherResultMarker =
		field === "processed" ? "parentFailed" : "parentProcessed";

	let raw: unknown;

	if (progressKey) {
		raw = await executor.execute(sql`
			WITH updated_child AS (
				UPDATE ${jobs}
				SET result = COALESCE(result, '{}'::jsonb) || jsonb_build_object(${resultMarker}::text, true)
				WHERE id = ${progressKey}::uuid
					AND parent_id = ${id}
					AND NOT (COALESCE(result, '{}'::jsonb) ? ${resultMarker})
					AND NOT (COALESCE(result, '{}'::jsonb) ? ${otherResultMarker})
				RETURNING id
			)
			UPDATE ${jobs}
			SET payload = jsonb_set(
				${normalizedPayload},
				${`{${field}}`},
				(COALESCE((${normalizedPayload}->>${field}), '0')::int + ${amount})::text::jsonb
			),
			updated_at = NOW()
			WHERE id = ${id}
				AND EXISTS (SELECT 1 FROM updated_child)
			RETURNING payload
		`);
	} else {
		raw = await executor.execute(sql`
			UPDATE ${jobs}
			SET payload = jsonb_set(
				${normalizedPayload},
				${`{${field}}`},
				(COALESCE((${normalizedPayload}->>${field}), '0')::int + ${amount})::text::jsonb
			),
			updated_at = NOW()
			WHERE id = ${id}
			RETURNING payload
		`);
	}

	const rows = extractRows(raw);
	if (rows.length === 0) {
		return null;
	}
	const payload = parseJsonColumn(
		(rows[0] as { payload?: unknown }).payload,
		"payload",
	);
	const parsed = batchParentPayloadSchema(payload);
	if (parsed instanceof type.errors) {
		return null;
	}
	return {
		processed: parsed.processed,
		failed: parsed.failed,
		total: parsed.total,
	};
}

export function createBatchRuns(db: () => DrizzleExecutor): BatchRuns {
	const service: BatchRuns = {
		async createBatch(parent, dispatch) {
			if (
				!isBatchParentJobType(parent.type) ||
				parent.status !== "in_progress"
			) {
				throw new Error(
					"Batch parents must be non-executable progress records",
				);
			}
			return db().transaction(async (tx) => {
				const [created] = await tx.insert(jobs).values(parent).returning();
				await tx.insert(jobs).values({
					...dispatch,
					...(dispatch.status === "in_progress" ? newLease : {}),
					parentId: created.id,
				});
				return mapJob(created);
			});
		},

		async finishBatch(id) {
			return finishBatchWith(db(), id);
		},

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

		/** Sets the dispatched item count while preserving progress recorded concurrently by children. */
		async setBatchTotal(parentId, total) {
			const [parent] = await db()
				.update(jobs)
				.set({
					payload: sql`jsonb_set(${normalizedPayloadExpression()}, '{total}', to_jsonb(${total}::int))`,
					updatedAt: new Date(),
				})
				.where(eq(jobs.id, parentId))
				.returning({ payload: jobs.payload });
			return batchParentPayloadSchema.assert(parent?.payload);
		},

		/** Applies the difference from the child’s last recorded outcome to its open parent. Returns null for stale attempts or closed batches. */
		async recordBatchChildOutcome(
			parentId,
			childId,
			attempt,
			processed,
			failed,
			claimToken,
		) {
			// Keep the child's last contribution in its payload across retry/stale recovery.
			// Applying both deltas in one update also accounts for mixed-result chunks.
			const payload = normalizedPayloadExpression();
			const result = await db().execute(sql`
				WITH previous AS (
					SELECT id, ${payload} AS data, COALESCE(result, '{}'::jsonb) AS legacy_result FROM ${jobs}
					WHERE id = ${childId} AND parent_id = ${parentId}
					  AND attempt_count = ${attempt} AND status = 'in_progress' AND ${activeClaim(claimToken)}
					FOR UPDATE
				), ambiguous_legacy AS (
					UPDATE ${jobs} parent SET status = 'failed', error = 'Legacy chunk progress requires a new batch', finished_at = NOW(), updated_at = NOW()
					FROM previous WHERE parent.id = ${parentId} AND parent.status = 'in_progress'
					AND previous.data->'batchOutcome' IS NULL
					AND (previous.legacy_result ? 'parentProcessed' OR previous.legacy_result ? 'parentFailed')
					AND jsonb_typeof(previous.data->'mediaIds') = 'array'
					AND CASE WHEN jsonb_typeof(previous.data->'mediaIds') = 'array' THEN jsonb_array_length(previous.data->'mediaIds') ELSE 0 END > 1
					RETURNING parent.id
				), recorded AS (
					UPDATE ${jobs} AS child SET payload = previous.data ||
						jsonb_build_object('batchOutcome', jsonb_build_object(
							'attempt', ${attempt}::int, 'processed', ${processed}::int, 'failed', ${failed}::int))
					FROM previous WHERE child.id = previous.id AND NOT EXISTS (SELECT 1 FROM ambiguous_legacy)
					RETURNING COALESCE((previous.data#>>'{batchOutcome,processed}')::int, CASE WHEN previous.legacy_result ? 'parentProcessed' THEN 1 ELSE 0 END) AS old_processed,
						COALESCE((previous.data#>>'{batchOutcome,failed}')::int, CASE WHEN previous.legacy_result ? 'parentFailed' THEN 1 ELSE 0 END) AS old_failed
				)
				UPDATE ${jobs} SET payload = ${payload} || jsonb_build_object(
					'processed', COALESCE((${payload}->>'processed')::int,0) + ${processed} - recorded.old_processed,
					'failed', COALESCE((${payload}->>'failed')::int,0) + ${failed} - recorded.old_failed
				), updated_at = NOW()
				FROM recorded WHERE id = ${parentId} AND status = 'in_progress'
				RETURNING payload
			`);
			const [row] = extractRows(result);
			if (!row || typeof row !== "object" || !("payload" in row)) return null;
			return batchParentPayloadSchema.assert(
				parseJsonColumn(row.payload, "payload"),
			);
		},

		async incrementProgress(
			id: string,
			progressKey?: string,
			amount = 1,
		): Promise<BatchProgress | null> {
			return incrementBatchCount(db, id, "processed", progressKey, amount);
		},

		async incrementFailedCount(
			id: string,
			progressKey?: string,
			amount = 1,
		): Promise<BatchProgress | null> {
			return incrementBatchCount(db, id, "failed", progressKey, amount);
		},
	};
	return service;
}
