import { savedCcipChunk } from "./job-payload";
import { mediaProcessingStates as states } from "../schema";
import {
	activeClaim,
	publicationSettled,
	jobClock,
	leaseDeadline,
	newLease,
	releaseLease,
} from "./job-lease";
import {
	inferenceStages,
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

const aiTypes = new Set<string>(workerAiStages.flat());

function pendingWorkerJobs() {
	// Match the partial pending-job indexes even with a generic query plan.
	return sql`active_runs.status = 'pending' AND active_runs.type <> 'import_request'
 AND (active_runs.available_at IS NULL OR active_runs.available_at <= statement_timestamp())
		AND NOT ${savedCcipChunk()} AND active_runs.type NOT IN ('import_batch_target','bulk_tagging_dispatch','batch_ccip_dispatch','extract_embedding_batch')
 AND NOT EXISTS (SELECT 1 FROM active_runs saved WHERE saved.id=active_runs.parent_id
 AND saved.type IN ('bulk_tagging_parent','batch_ccip_parent','thumbnail_generation_parent'))
		AND active_runs.type NOT IN ${sqlTuple([...batchParentJobTypes])}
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

// Only fixed batches may share a slot. Keep individual IDs, attempts and
// cancellation fences. A standalone request always gets its own token.
function buildAiClaimQuery(
	conditions: SQL[],
	types: string[],
	limit: number,
	grouped = false,
	maxAiClaimItems?: number,
) {
	const bound = grouped
		? Math.min(limit * 25, maxAiClaimItems ?? limit * 25)
		: limit;
	// Pool admission is serialized across workers. Exclude live owners here,
	// then collapse equal inputs within the bounded candidate page too.
	// Keep each parent ticket pending until it can read the committed result.
	const singleTypes = sqlTuple(inferenceStages.map((stage) => stage.types[0]));
	const sameBatch = sql.join(
		inferenceStages.map(
			(stage) => sql`(c.type=${stage.types[0]} AND root.type=${stage.parent})`,
		),
		sql` OR `,
	);
	const candidates = sql`SELECT DISTINCT ON (type, source_id, input_key) page.*
	FROM (SELECT candidate.*,
	 CASE WHEN candidate.type IN ${singleTypes}
	 THEN coalesce(lower(candidate.payload->>'mediaId'),candidate.id::text)
	 ELSE candidate.id::text END AS input_key
	FROM (
  SELECT candidate.*
  FROM unnest(ARRAY[${sql.join(
		types.map((type) => sql`${type}`),
		sql`,`,
	)}]::text[]) AS requested(kind)
  CROSS JOIN LATERAL (
   SELECT id, type, source_id, parent_id, created_at, payload FROM active_runs
   WHERE active_runs.type=requested.kind
   AND (active_runs.type NOT IN ${singleTypes}
    OR NOT EXISTS (SELECT 1 FROM active_runs busy
      WHERE busy.status='in_progress' AND busy.type=active_runs.type
      AND busy.source_id=active_runs.source_id
      AND lower(busy.payload->>'mediaId')=lower(active_runs.payload->>'mediaId')))
   AND ${sql.join(conditions, sql` AND `)}
   ORDER BY (parent_id IS NULL) DESC, created_at, id
   LIMIT ${bound} FOR UPDATE SKIP LOCKED
  ) candidate
  ORDER BY (candidate.parent_id IS NULL) DESC, candidate.created_at, candidate.id
  LIMIT ${bound}) candidate) page
	ORDER BY type, source_id, input_key, (parent_id IS NULL) DESC, created_at, id`;
	if (!grouped)
		return sql`WITH next_jobs AS (${candidates}) ${buildClaimUpdate()}`;
	return sql`
  WITH candidates AS (${candidates}), ordered AS (
   SELECT c.id, c.type, c.source_id,
    row_number() OVER (ORDER BY (c.parent_id IS NULL) DESC, c.created_at, c.id) AS pos,
    CASE WHEN c.payload->>'mediaId' IS NOT NULL AND
     (${sameBatch})
     THEN root.id ELSE c.id END AS scope
   FROM candidates c LEFT JOIN active_runs root ON root.id=CASE
    WHEN c.parent_id IS NULL THEN NULL
    WHEN pg_input_is_valid(c.payload->>'importBatchId','uuid')
     THEN (c.payload->>'importBatchId')::uuid ELSE NULL END
  ), slots AS MATERIALIZED (
   SELECT array_agg(id) AS ids, gen_random_uuid() AS token FROM ordered
   -- Spread the image budget across slots even when it is below 25 per slot.
   GROUP BY ((pos-1) * ${limit}::int) / ${bound}::int, scope, type, source_id
   ORDER BY min(pos) LIMIT ${limit}
  ), next_jobs AS (SELECT unnest(ids) AS work_id, token AS slot_token FROM slots)
  ${buildClaimUpdate(true)}`;
}

function buildClaimUpdate(grouped = false) {
	// Match the UTC timestamps used by the typed job queries across driver parsers.
	const claimedAt = jobClock;
	return sql`
		UPDATE active_runs
		SET status = 'in_progress',available_at=NULL,
			attempt_count = attempt_count + 1,
			claim_token = ${grouped ? sql`slot_token` : sql`gen_random_uuid()`},
			lease_expires_at = ${leaseDeadline},
			started_at = ${claimedAt},
			finished_at = NULL,
			cancel_requested_at = NULL,
			cancelled_at = NULL,
			updated_at = ${claimedAt}
		${grouped ? sql`FROM next_jobs WHERE id = work_id` : sql`WHERE id IN (SELECT id FROM next_jobs)`}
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
		.select({
			count: aiPool
				? sql<number>`count(distinct ${jobs.claimToken})::int`
				: sql<number>`count(*)::int`,
		})
		.from(jobs)
		.where(
			and(
				sql`${jobs.status} = 'in_progress'`,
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

export async function claimSubmissions(
	db: DrizzleExecutor,
	sourceId: string,
	ids: string[],
	type: "import_register" | "import_upload",
) {
	const rows = await db
		.update(jobs)
		.set({
			status: "in_progress",
			attemptCount: sql`attempt_count + 1`,
			...newLease,
			startedAt: jobClock,
			updatedAt: jobClock,
		})
		.where(
			and(
				inArray(jobs.id, ids),
				eq(jobs.type, type),
				eq(jobs.mediaSourceId, sourceId),
				eq(jobs.status, "pending"),
				sql`(payload->>'retrySubmission' IS DISTINCT FROM 'true' OR payload->>'awaitingFile'='true')`,
			),
		)
		.returning();
	return rows.map(mapJob);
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
				.returning({
					parentId: jobs.parentId,
					payload: sql<unknown>`case when type in ('import_upload','import_register') then payload end`,
				});
			const context = renewed?.payload ? readImportBatch(renewed) : undefined;
			if (context)
				await db()
					.update(jobs)
					.set({ updatedAt: jobClock })
					.where(
						and(
							eq(jobs.id, context.importBatchId),
							eq(jobs.status, "in_progress"),
							sql`updated_at < ${jobClock} - interval '1 minute'`,
						),
					);
			return !!renewed;
		},
		async peekPendingTypes() {
			// Seek past all rows of the last type in a single snapshot. A long
			// backlog of one type must not hide other pools or trigger empty claims.
			const pending = pendingWorkerJobs();
			const rows = await db().select({ type: sql<string>`pending_types.type` })
				.from(sql`(
    WITH RECURSIVE kinds(type) AS (
     (SELECT type FROM active_runs WHERE ${pending} ORDER BY type LIMIT 1)
     UNION ALL
     SELECT next_kind.type FROM kinds
     CROSS JOIN LATERAL (
      SELECT type FROM active_runs WHERE type > kinds.type AND ${pending}
      ORDER BY type LIMIT 1
     ) AS next_kind
    )
    SELECT type FROM kinds
   ) AS pending_types`);
			return rows.map((row) => row.type);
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

		async claimPending(limit, options): Promise<Job[]> {
			if (
				options?.groupAi &&
				options.maxAiClaimItems !== undefined &&
				options.maxAiClaimItems <= 0
			)
				return [];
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

			const priorityTypes =
				options?.poolLimit !== undefined &&
				options.includeTypes?.length &&
				options.includeTypes.every((type) => aiTypes.has(type))
					? [...new Set(options.includeTypes)]
					: undefined;
			if (!priorityTypes && options?.includeTypes?.length) {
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
					priorityTypes
						? buildAiClaimQuery(
								conditions,
								priorityTypes,
								slots,
								options?.groupAi,
								options?.maxAiClaimItems,
							)
						: buildSimpleClaimQuery(
								conditions,
								slots,
								options?.preferStandalone,
							),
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
