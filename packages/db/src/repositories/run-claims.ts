import { mediaProcessingStates as states } from "../schema";
import {
	activeClaim,
	publicationSettled,
	jobClock,
	leaseDeadline,
	releaseLease,
} from "./job-lease";
import {
	workerAiStages,
	batchParentJobTypes,
	readImportBatch,
	type RunClaims,
	type Job,
} from "@solid-imager/core/jobs";
import {
	and,
	asc,
	eq,
	inArray,
	isNotNull,
	isNull,
	lt,
	notInArray,
	type SQL,
	sql,
} from "drizzle-orm";
import {
	reconcileStaleImportBatches,
	sealImportScan,
	importStageReady,
	settleImportTarget,
} from "./import-batch";
import { activeRuns as jobs } from "../run-storage";
import { regionProcessingStates } from "../schema";
import type { DrizzleExecutor } from "../types";
import {
	mapJob,
	extractRows,
	mapClaimedJob,
	PARENT_CONTEXT,
} from "./run-mapper";

const PENDING_TYPE_SCAN_LIMIT = 64;

function pendingWorkerJobs() {
	// Match the partial pending-job indexes even with a generic query plan.
	return sql`active_runs.status = 'pending' AND active_runs.type <> 'import_request'
 AND (active_runs.available_at IS NULL OR active_runs.available_at <= statement_timestamp())
		AND active_runs.type NOT IN ${sqlTuple([...batchParentJobTypes, "import_batch_target"])}
		AND ${workerOwnedSubmission()}`;
}

/** External uploads and the initial scan own their reservations until a retry hands work to the worker. */
function workerOwnedSubmission() {
	return sql`(active_runs.type NOT IN ('import_register','import_upload') OR (active_runs.payload->>'retrySubmission' IS NOT DISTINCT FROM 'true' AND active_runs.payload->>'awaitingFile' IS DISTINCT FROM 'true'))`;
}

function buildSimpleClaimQuery(
	conditions: SQL[],
	limit: number,
	preferStandalone = false,
) {
	return sql`
		WITH next_jobs AS (
			SELECT id
			FROM active_runs
			WHERE ${sql.join(conditions, sql` AND `)}
			ORDER BY ${preferStandalone ? sql`(parent_id IS NULL) DESC,` : sql.empty()} created_at ASC, id ASC
			LIMIT ${limit}
			FOR UPDATE SKIP LOCKED
		)
		${buildClaimUpdate()}
	`;
}

function buildClaimUpdate() {
	// Match the UTC timestamps used by the typed job queries across driver parsers.
	const claimedAt = jobClock;
	return sql`
		UPDATE active_runs
		SET status = 'in_progress',available_at=NULL,
			attempt_count = attempt_count + 1,
			claim_token = gen_random_uuid(),
			lease_expires_at = ${leaseDeadline},
			started_at = ${claimedAt},
			finished_at = NULL,
			cancel_requested_at = NULL,
			cancelled_at = NULL,
			updated_at = ${claimedAt}
		WHERE id IN (SELECT id FROM next_jobs)
		RETURNING
			id,
			type,
			source_id AS "mediaSourceId",
			status,
			payload,
			result,
			error,
			created_at AT TIME ZONE 'UTC' AS "createdAt",
			updated_at AT TIME ZONE 'UTC' AS "updatedAt",
			parent_id AS "parentId",
			cancel_requested_at AT TIME ZONE 'UTC' AS "cancelRequestedAt",
			cancelled_at AT TIME ZONE 'UTC' AS "cancelledAt",
			attempt_count AS "attemptCount",
			claim_token AS "claimToken",
			lease_expires_at AS "leaseExpiresAt",
			available_at AS "availableAt",retry_count AS "retryCount",
			started_at AT TIME ZONE 'UTC' AS "startedAt",
			finished_at AT TIME ZONE 'UTC' AS "finishedAt",
			artifact_path AS "artifactPath",
			artifact_file_name AS "artifactFileName",
			artifact_content_type AS "artifactContentType",
			artifact_size AS "artifactSize",
			artifact_expires_at AT TIME ZONE 'UTC' AS "artifactExpiresAt"
	`;
}

function sqlTuple(values: string[]) {
	return sql`(${sql.join(
		values.map((value) => sql`${value}`),
		sql`, `,
	)})`;
}

// Both dispatch paths must charge the same cross-process pool. An attached
// task is already counted by its job and must never consume a second slot.
export async function lockWorkerPool(tx: DrizzleExecutor, first?: string) {
	// Separate statement after locking: READ COMMITTED must see the previous claimant.
	await tx.execute(sql`SELECT pg_advisory_xact_lock(619, 1)`);
	const ai = workerAiStages.flat();
	const aiPool = first && ai.some((type) => type === first);
	const kinds =
		first === "generate_thumbnail"
			? ["thumbnail"]
			: first === "source_export"
				? []
				: aiPool
					? ["tagging", "ccip"]
					: ["metadata"];
	const pool =
		first === "generate_thumbnail" || first === "source_export"
			? eq(jobs.type, first)
			: aiPool
				? inArray(jobs.type, ai)
				: notInArray(jobs.type, [...ai, "generate_thumbnail", "source_export"]);
	const [busy] = await tx
		.select({ count: sql<number>`count(*)::int` })
		.from(jobs)
		.where(
			and(
				eq(jobs.status, "in_progress"),
				isNotNull(jobs.claimToken),
				pool,
				workerOwnedSubmission(),
			),
		);

	if (!kinds.length) return { pool, busy: busy.count };
	const [standalone] = await tx
		.select({ count: sql<number>`count(*)::int` })
		.from(states)
		.where(
			and(
				eq(states.status, "in_progress"),
				isNull(states.ticketId),
				inArray(states.taskKind, kinds),
			),
		);
	let regions = 0;
	if (aiPool) {
		const [active] = await tx
			.select({ count: sql<number>`count(*)::int` })
			.from(regionProcessingStates)
			.where(eq(regionProcessingStates.status, "in_progress"));
		regions = active.count;
	}
	return { pool, busy: busy.count + standalone.count + regions };
}

export function createRunClaims(db: () => DrizzleExecutor): RunClaims {
	const service: RunClaims = {
		async renewLease(id, attempt, claimToken) {
			const [renewed] = await db()
				.update(jobs)
				.set({ updatedAt: jobClock, leaseExpiresAt: leaseDeadline })
				.where(
					and(
						eq(jobs.id, id),
						eq(jobs.status, "in_progress"),
						eq(jobs.attemptCount, attempt),
						activeClaim(claimToken),
						isNull(jobs.cancelRequestedAt),
					),
				)
				.returning({ id: jobs.id });
			return !!renewed;
		},
		async peekPendingTypes() {
			// Avoid scanning an entire import on every poll. A partial list could
			// starve a less common type, so never use it to exclude a pool.
			const rows = await db()
				.select({ type: jobs.type })
				.from(jobs)
				.where(pendingWorkerJobs())
				.limit(PENDING_TYPE_SCAN_LIMIT);
			return rows.length === PENDING_TYPE_SCAN_LIMIT
				? null
				: [...new Set(rows.map((row) => row.type))];
		},

		async findPending(
			limit: number,
			options?: {
				excludeTypes?: string[];
				includeTypes?: string[];
			},
		): Promise<Job[]> {
			if (options?.excludeTypes?.length && options?.includeTypes?.length) {
				throw new Error(
					"Cannot use excludeTypes and includeTypes simultaneously.",
				);
			}

			const conditions = [pendingWorkerJobs()];

			if (options?.excludeTypes?.length) {
				conditions.push(notInArray(jobs.type, options.excludeTypes));
			}

			if (options?.includeTypes?.length) {
				conditions.push(inArray(jobs.type, options.includeTypes));
			}

			const rows = await db()
				.select()
				.from(jobs)
				.where(and(...conditions))
				.orderBy(asc(jobs.createdAt))
				.limit(limit);
			return rows.map(mapJob);
		},

		async claimPending(
			limit: number,
			options?: {
				excludeTypes?: string[];
				includeTypes?: string[];
				poolLimit?: number;
				createdBefore?: Date;
				preferStandalone?: boolean;
				standaloneOnly?: boolean;
			},
		): Promise<Job[]> {
			if (limit <= 0) {
				return [];
			}

			if (options?.excludeTypes?.length && options?.includeTypes?.length) {
				throw new Error(
					"Cannot use excludeTypes and includeTypes simultaneously.",
				);
			}

			const conditions = [pendingWorkerJobs(), importStageReady()];

			if (options?.excludeTypes?.length) {
				conditions.push(sql`type NOT IN ${sqlTuple(options.excludeTypes)}`);
			}

			if (options?.includeTypes?.length) {
				conditions.push(sql`type IN ${sqlTuple(options.includeTypes)}`);
			}

			if (options?.standaloneOnly)
				conditions.push(sql`active_runs.parent_id IS NULL`);
			if (options?.createdBefore) {
				// Keep whole import batches in the same model turn, even when a single
				// started that turn while a batch was still preparing its last media.
				// Database-generated created_at uses the session's local timezone.
				const cutoff = sql`${options.createdBefore.toISOString()}::timestamptz::timestamp`;
				conditions.push(sql`(active_runs.created_at <= ${cutoff} OR EXISTS (
					SELECT 1 FROM active_runs target JOIN active_runs root ON root.id = target.parent_id
					WHERE target.id=active_runs.parent_id AND root.created_at <= ${cutoff}
					AND root.id::text=active_runs.payload->>'importBatchId'
				))`);
			}
			// A transfer owns its source until it finishes. Only the oldest ready
			// transfer for each source may enter a multi-row claim.
			conditions.push(sql`(active_runs.type NOT IN ('source_export','source_restore') OR active_runs.source_id IS NULL OR (EXISTS (
 SELECT 1 FROM source_sync_runs gate WHERE gate.source_id=active_runs.source_id
 AND (gate.claim_token IS NULL OR gate.lease_expires_at<=clock_timestamp()) FOR UPDATE SKIP LOCKED
 ) AND NOT EXISTS (
 SELECT 1 FROM active_runs other WHERE other.source_id=active_runs.source_id AND other.type IN ('source_restore','source_export')
 AND (other.status='in_progress' OR (other.status='pending' AND (other.available_at IS NULL OR other.available_at<=statement_timestamp())
 AND (other.created_at,other.id)<(active_runs.created_at,active_runs.id))))))`);
			// Batch dependency subqueries can trigger expensive JIT compilation even
			// when the pending queue is empty. Scope this setting to the claim's
			// transaction so pooled connections retain their normal JIT behavior.
			const result: unknown = await db().transaction(async (tx) => {
				await tx.execute(sql`SET LOCAL jit = off`);
				let slots = limit;
				if (options?.poolLimit !== undefined) {
					const { pool, busy } = await lockWorkerPool(
						tx,
						options.includeTypes?.[0],
					);
					slots = Math.min(limit, options.poolLimit - busy);
					if (slots <= 0) return [];
					conditions.push(pool);
				}
				return tx.execute(
					buildSimpleClaimQuery(conditions, slots, options?.preferStandalone),
				);
			});

			return extractRows(result).map(mapClaimedJob);
		},

		async requeueStaleInProgress(): Promise<number> {
			const olderThan = sql`(statement_timestamp() AT TIME ZONE 'UTC') - interval '1 hour'`;
			// A tokenless pre-migration job is recovered only after its old heartbeat goes stale.
			const expiredLease = sql`(${publicationSettled} AND (
				(active_runs.lease_expires_at <= statement_timestamp() AND active_runs.claim_token = (
					SELECT candidate.claim_token FROM active_runs AS candidate
					WHERE candidate.id=active_runs.id AND candidate.status='in_progress'
					  AND candidate.lease_expires_at <= statement_timestamp()
					FOR UPDATE SKIP LOCKED
				)) OR (
					active_runs.lease_expires_at IS NULL AND active_runs.claim_token IS NULL
					AND active_runs.updated_at < ${olderThan}
				)
			))`;
			const recovered = await db().transaction(async (tx) => {
				const staleBaseCondition = and(
					eq(jobs.status, "in_progress"),
					expiredLease,
					notInArray(jobs.type, [
						...batchParentJobTypes,
						"import_batch_target",
					]),
					workerOwnedSubmission(),
				);
				const cancelledRows = await tx
					.update(jobs)
					.set({
						...releaseLease,
						status: "cancelled",
						cancelledAt: jobClock,
						finishedAt: jobClock,
						artifactPath: null,
						artifactFileName: null,
						artifactContentType: null,
						artifactSize: null,
						artifactExpiresAt: null,
						updatedAt: jobClock,
					})
					.where(and(staleBaseCondition, isNotNull(jobs.cancelRequestedAt)))
					.returning({ ...PARENT_CONTEXT, id: jobs.id });
				// A crashed worker will never call finishAttempt. Recovery owns both
				// this terminal cancellation and the aggregate's early-failure policy.
				for (const child of cancelledRows) {
					const context = readImportBatch(child);
					if (context) await settleImportTarget(tx, context);
				}
				// A disconnected uploader or directory scanner cannot be resumed by a worker.
				await sealImportScan(tx, lt(jobs.updatedAt, olderThan), true);
				const expired = await tx
					.update(jobs)
					.set({
						...releaseLease,
						status: sql`CASE WHEN cancel_requested_at IS NULL THEN 'failed'::job_status ELSE 'cancelled'::job_status END`,
						cancelledAt: sql`CASE WHEN cancel_requested_at IS NOT NULL THEN now() END`,
						error: sql`CASE WHEN cancel_requested_at IS NULL THEN 'Import submission interrupted' END`,
						finishedAt: jobClock,
						updatedAt: jobClock,
					})
					.where(
						and(
							inArray(jobs.type, ["import_upload", "import_register"]),
							sql`NOT ${workerOwnedSubmission()}`,
							inArray(jobs.status, ["pending", "in_progress"]),
							sql`(CASE WHEN active_runs.status='pending' THEN active_runs.updated_at < ${olderThan} ELSE ${expiredLease} END)`,
							sql`(active_runs.status = 'in_progress' OR NOT EXISTS (
								SELECT 1 FROM active_runs target JOIN active_runs root ON root.id = target.parent_id WHERE target.id = active_runs.parent_id AND root.updated_at >= ${olderThan} AND root.payload->>'scanFailed' IS DISTINCT FROM 'true'
							))`,
						),
					)
					.returning(PARENT_CONTEXT);
				for (const child of expired) {
					const context = readImportBatch(child);
					if (context) await settleImportTarget(tx, context);
				}
				const parentIds = new Set(
					cancelledRows.flatMap((child) =>
						child.parentId ? [child.parentId] : [],
					),
				);
				for (const parentId of [...parentIds].sort()) {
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
								eq(jobs.id, parentId),
								eq(jobs.status, "in_progress"),
								inArray(jobs.type, [...batchParentJobTypes]),
							),
						);
				}

				const rows = await tx
					.update(jobs)
					.set({
						...releaseLease,
						status: "pending",
						result: null,
						error: null,
						startedAt: null,
						updatedAt: jobClock,
					})
					.where(and(staleBaseCondition, isNull(jobs.cancelRequestedAt)))
					.returning({ id: jobs.id });

				// The job owns these stages even when their own heartbeat expires later.
				// Release them under the same job locks, keeping retries attached to the ticket.
				for (const [tickets, cancelled] of [
					[rows, false],
					[cancelledRows, true],
				] as const) {
					if (!tickets.length) continue;
					await tx
						.update(states)
						.set({
							...releaseLease,
							claimedAt: null,
							heartbeatAt: null,
							status: cancelled ? "failed" : "pending",
							lastError: cancelled ? "Cancelled" : null,
							availableAt: cancelled ? null : sql`clock_timestamp()`,
							updatedAt: sql`clock_timestamp()`,
						})
						.where(
							and(
								inArray(
									states.ticketId,
									tickets.map((ticket) => ticket.id),
								),
								eq(states.status, "in_progress"),
							),
						);
				}
				return rows.length + cancelledRows.length + expired.length;
			});
			await reconcileStaleImportBatches(db(), olderThan);
			return recovered;
		},
	};
	return service;
}
