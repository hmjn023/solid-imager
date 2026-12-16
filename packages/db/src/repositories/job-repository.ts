import { bindJsonb } from "../jsonb";
import { mediaProcessingStates as states } from "../schema";
import {
	activeClaim,
	JobOutputError,
	jobClock,
	leaseDeadline,
	newLease,
	releaseLease,
} from "./job-lease";
import { ResourceConflictError } from "@solid-imager/core/errors";
import {
	AUTO_RETRY_TYPES,
	workerAiStages,
	MAX_JOB_RETRIES,
	batchParentJobTypes,
	readImportBatch,
	hasBatchTargetHistory,
	canResumeCancelledItems,
	type BatchProgress,
	type IJobRepository,
	type Job,
	type NewJob,
	jobTerminalStatusSchema,
	isBatchParentJobType,
} from "@solid-imager/core/jobs";
import { batchParentPayloadSchema } from "@solid-imager/core/tagging";
import { TAG_DICTIONARY_JOB } from "@solid-imager/core/tags";
import { generateThumbnailJobPayloadSchema } from "@solid-imager/core/thumbnails";
import { isJobStatus, isRecord } from "@solid-imager/core/utils";
import {
	and,
	asc,
	desc,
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
	bindImportMedia,
	reconcileStaleImportBatches,
	sealImportScan,
	importStageReady,
	lockBatchAdmissions,
	settleImportTarget,
} from "./import-batch";
import { vectorStamp, vectorRevision } from "./vector-write";
import { activeRuns as jobs } from "../run-storage";
import { medias, regionProcessingStates } from "../schema";
import {
	CCIP_MODEL,
	CCIP_EMBEDDING_VERSION,
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	embeddingExtractionPayloadSchema,
} from "@solid-imager/core/search";
import { normalizedPayloadExpression } from "./job-payload";
import type { DrizzleExecutor } from "../types";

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

const PENDING_TYPE_SCAN_LIMIT = 64;

// Only child jobs can carry an import context. Avoid transferring the input
// and result of every standalone job back from the database on transitions.
const PARENT_CONTEXT = {
	parentId: jobs.parentId,
	payload:
		sql`CASE WHEN ${jobs.parentId} IS NOT NULL THEN ${jobs.payload} END`.mapWith(
			jobs.payload,
		),
};

type RawClaimedJob = {
	id: unknown;
	type: unknown;
	mediaSourceId: unknown;
	status: unknown;
	payload: unknown;
	result: unknown;
	error: unknown;
	createdAt: unknown;
	updatedAt: unknown;
	parentId: unknown;
	cancelRequestedAt: unknown;
	cancelledAt: unknown;
	attemptCount: unknown;
	claimToken: unknown;
	leaseExpiresAt: unknown;
	availableAt: unknown;
	retryCount: unknown;
	startedAt: unknown;
	finishedAt: unknown;
	artifactPath: unknown;
	artifactFileName: unknown;
	artifactContentType: unknown;
	artifactSize: unknown;
	artifactExpiresAt: unknown;
};

function mapJob(row: typeof jobs.$inferSelect): Job {
	return {
		id: row.id,
		type: row.type,
		mediaSourceId: row.mediaSourceId,
		status: isJobStatus(row.status) ? row.status : "pending",
		payload: row.payload,
		result: row.result,
		error: row.error,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		parentId: row.parentId,
		cancelRequestedAt: row.cancelRequestedAt,
		cancelledAt: row.cancelledAt,
		attemptCount: row.attemptCount,
		claimToken: row.claimToken,
		leaseExpiresAt: row.leaseExpiresAt,
		availableAt: row.availableAt,
		retryCount: row.retryCount,
		startedAt: row.startedAt,
		finishedAt: row.finishedAt,
		artifactPath: row.artifactPath,
		artifactFileName: row.artifactFileName,
		artifactContentType: row.artifactContentType,
		artifactSize: row.artifactSize,
		artifactExpiresAt: row.artifactExpiresAt,
	};
}

function mediaWork(job: NewJob) {
	if (
		job.parentId ||
		!job.mediaSourceId ||
		(job.status && job.status !== "pending") ||
		(job.type !== "processMedia" && job.type !== "auto_tagging") ||
		!isRecord(job.payload) ||
		typeof job.payload.mediaId !== "string" ||
		!validMediaId.test(job.payload.mediaId)
	)
		return null;
	return {
		sourceId: job.mediaSourceId,
		mediaId: job.payload.mediaId.toLowerCase(),
		payload: job.payload,
	};
}
const validMediaId =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stampedWork(
	job: NewJob,
	request: NonNullable<ReturnType<typeof mediaWork>>,
) {
	const { sourceId, mediaId, payload } = request;
	return {
		...job,
		payload: sql`${bindJsonb({ ...payload, mediaId })} || jsonb_build_object('workRevision',
 coalesce((select ${vectorStamp} from ${medias} where ${medias.id}=${mediaId} and ${medias.mediaSourceId}=${sourceId}),'missing'))`,
	};
}

async function admitMediaWork(
	database: DrizzleExecutor,
	job: NewJob,
	request: NonNullable<ReturnType<typeof mediaWork>>,
) {
	const { sourceId, mediaId, payload } = request;
	return database.transaction(async (tx) => {
		for (let i = 0; i < 3; i++) {
			const [created] = await tx
				.insert(jobs)
				.values(stampedWork(job, request))
				.onConflictDoNothing()
				.returning();
			if (created) return { job: mapJob(created), inserted: true };
			const [active] = await tx
				.select()
				.from(jobs)
				.where(
					and(
						eq(jobs.type, job.type),
						eq(jobs.mediaSourceId, sourceId),
						isNull(jobs.parentId),
						inArray(jobs.status, ["pending", "in_progress"]),
						sql`${jobs.payload}->>'mediaId'=${mediaId} AND ${jobs.payload}->>'workRevision'=coalesce((select ${vectorStamp} from ${medias} where ${medias.id}=${mediaId} and ${medias.mediaSourceId}=${sourceId}),'missing')
 AND coalesce(${jobs.payload}->>'force','false')=${String(payload.force === true)}
 AND coalesce(${jobs.payload}->>'skipMetadataExtraction','false')=${String(payload.skipMetadataExtraction === true)}
 AND coalesce(${jobs.payload}->>'sourcePath','')=${typeof payload.sourcePath === "string" ? payload.sourcePath : ""}`,
					),
				)
				.for("update");
			if (!active) continue;
			if (active.cancelRequestedAt)
				throw new ResourceConflictError("Media work cancellation is pending");
			return { job: mapJob(active), inserted: false };
		}
		throw new ResourceConflictError("Cannot resolve active media work");
	});
}

/** Only standalone single-media requests share work. A child owes progress to its own parent. */
function standaloneVector(job: NewJob) {
	if (
		job.parentId ||
		!job.mediaSourceId ||
		(job.status && job.status !== "pending") ||
		(job.type !== "extract_ccip_vector" &&
			job.type !== "extract_embedding_vector") ||
		!isRecord(job.payload) ||
		typeof job.payload.mediaId !== "string"
	)
		return null;
	const { mediaId, force } = embeddingExtractionPayloadSchema.parse(
		job.payload,
	);
	const model =
		job.type === "extract_ccip_vector" ? CCIP_MODEL : EMBEDDING_GEMMA_MODEL;
	const version =
		job.type === "extract_ccip_vector"
			? CCIP_EMBEDDING_VERSION
			: EMBEDDING_GEMMA_VERSION;
	return {
		sourceId: job.mediaSourceId,
		mediaId: mediaId.toLowerCase(),
		force,
		model,
		version,
		payload: job.payload,
	};
}

function vectorRevisionSql(
	request: NonNullable<ReturnType<typeof standaloneVector>>,
) {
	const { sourceId, mediaId, model, version } = request;
	return sql`${vectorRevision(model, version, "")}::text || coalesce((select ${vectorStamp} from ${medias} where ${medias.id}=${mediaId} and ${medias.mediaSourceId}=${sourceId}),'missing')`;
}

function stampedVector(
	job: NewJob,
	request: NonNullable<ReturnType<typeof standaloneVector>>,
) {
	const { mediaId, force, payload } = request;
	return {
		...job,
		payload: sql`${bindJsonb({ ...payload, mediaId, force })} || jsonb_build_object('vectorRevision',${vectorRevisionSql(request)})`,
	};
}

/** Include in the failed → pending UPDATE, so an obsolete job keeps its failure history. */
function currentJobRevision(job: Job) {
	if (!isRecord(job.payload)) return;
	const pending = { ...job, status: "pending" as const };
	const vector =
		typeof job.payload.vectorRevision === "string"
			? standaloneVector(pending)
			: undefined;
	if (vector)
		return sql`${jobs.payload}->>'vectorRevision'=(${vectorRevisionSql(vector)})`;
	const media = mediaWork(pending);
	if (media && job.payload.workRevision !== undefined)
		return sql`${jobs.payload}->>'workRevision' = coalesce((select ${vectorStamp} from ${medias} where ${medias.id}=${media.mediaId} and ${medias.mediaSourceId}=${media.sourceId}),'missing')`;
}

/** Only the failed standalone attempt that the caller inspected may be reopened.
 * The partition's unique index is the arbiter if another producer wins the race. */
export async function retryStandaloneRun(db: DrizzleExecutor, current: Job) {
	if (current.status !== "failed" || current.parentId)
		return { status: "invalid" } as const;
	const revision = currentJobRevision(current);
	try {
		const [row] = await db
			.update(jobs)
			.set({
				status: "pending",
				claimToken: null,
				leaseExpiresAt: null,
				availableAt: null,
				retryCount: 0,
				error: null,
				result: null,
				cancelRequestedAt: null,
				cancelledAt: null,
				startedAt: null,
				finishedAt: null,
				artifactPath: null,
				artifactFileName: null,
				artifactContentType: null,
				artifactSize: null,
				artifactExpiresAt: null,
				updatedAt: jobClock,
			})
			.where(
				and(
					eq(jobs.id, current.id),
					eq(jobs.type, current.type),
					isNull(jobs.parentId),
					eq(jobs.status, "failed"),
					eq(jobs.attemptCount, current.attemptCount ?? 0),
					revision,
				),
			)
			.returning();
		if (row) return { status: "queued", job: mapJob(row) } as const;
	} catch (error) {
		// SQLSTATE is stable across Bun.SQL and pg. Partition index names are generated
		// by PostgreSQL, and differ from the legacy names. This statement only changes
		// admission into active work, never a primary key or the media identity.
		const cause = error instanceof Error ? error.cause : undefined;
		if (
			isRecord(cause) &&
			(cause.code === "23505" || cause.errno === "23505") &&
			[
				"generate_thumbnail",
				"processMedia",
				"auto_tagging",
				"extract_ccip_vector",
				"extract_embedding_vector",
			].includes(current.type)
		)
			return { status: "conflict" } as const;
		throw error;
	}
	if (revision) return { status: "stale" } as const;
	const [existing] = await db
		.select({ attemptCount: jobs.attemptCount })
		.from(jobs)
		.where(eq(jobs.id, current.id));
	if (!existing) return { status: "missing" } as const;
	if (existing.attemptCount !== (current.attemptCount ?? 0))
		return { status: "stale" } as const;
	return { status: "invalid" } as const;
}

async function admitVector(
	database: DrizzleExecutor,
	job: NewJob,
	request: NonNullable<ReturnType<typeof standaloneVector>>,
) {
	const { sourceId, mediaId, force } = request;
	return database.transaction(async (tx) => {
		// The partial index arbitrates admission. A conflicting insert may be invisible
		// to that statement's snapshot, so read the winner in a fresh statement.
		for (let attempt = 0; attempt < 3; attempt++) {
			const [created] = await tx
				.insert(jobs)
				.values(stampedVector(job, request))
				.onConflictDoNothing()
				.returning();
			if (created) return { job: mapJob(created), inserted: true };
			const [active] = await tx
				.select()
				.from(jobs)
				.where(
					and(
						eq(jobs.type, job.type),
						eq(jobs.mediaSourceId, sourceId),
						isNull(jobs.parentId),
						inArray(jobs.status, ["pending", "in_progress"]),
						sql`${jobs.payload}->>'mediaId' = ${mediaId}`,
						sql`COALESCE(${jobs.payload}->>'force','false') = ${String(force)}`,
						sql`${jobs.payload}->>'vectorRevision' = (${vectorRevisionSql(request)})`,
					),
				)
				.for("update");
			if (!active) continue; // The winner finished between INSERT and SELECT.
			if (active.cancelRequestedAt)
				throw new ResourceConflictError(
					"Vector extraction cancellation is pending",
				);
			return { job: mapJob(active), inserted: false };
		}
		throw new ResourceConflictError(
			"Unable to resolve vector extraction conflict",
		);
	});
}

/** Creates the database repository that claims jobs and persists their execution state and batch progress. */
export function createJobRepository(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
): IJobRepository {
	const db = () => getExecutor();

	return {
		async create(job: NewJob): Promise<Job> {
			const work = mediaWork(job);
			if (work) return (await admitMediaWork(db(), job, work)).job;
			const request = standaloneVector(job);
			if (request) return (await admitVector(db(), job, request)).job;
			const running =
				job.status === "in_progress" &&
				!isBatchParentJobType(job.type) &&
				job.type !== "import_batch_target" &&
				job.type !== "import_batch_parent";
			const [created] = await db()
				.insert(jobs)
				.values(running ? { ...job, ...newLease } : job)
				.returning();
			return mapJob(created);
		},

		async enqueueMany(items, options) {
			const batchSize = 500;
			let inserted = 0;
			for (let offset = 0; offset < items.length; offset += batchSize) {
				const batch = items.slice(offset, offset + batchSize);
				const rest: NewJob[] = [];
				const unique = batch.flatMap((item) => {
					const work = mediaWork(item);
					if (work) return [stampedWork(item, work)];
					const vector = standaloneVector(item);
					if (vector) return [stampedVector(item, vector)];
					rest.push(item);
					return [];
				});
				if (unique.length) {
					const rows = await db().transaction(async (tx) => {
						const added = await tx
							.insert(jobs)
							.values(unique)
							.onConflictDoNothing()
							.returning({ id: jobs.id });
						if (added.length === unique.length) return added;
						// ON CONFLICT can skip a concurrent winner invisible to the INSERT.
						// In a fresh snapshot every shared request must still have a live,
						// non-cancelling match. Roll back the page so callers can retry individually.
						const inputs = sql.join(
							unique.map(
								(item) =>
									sql`(${item.type}::text,${item.mediaSourceId}::uuid,${item.payload})`,
							),
							sql`,`,
						);
						const missing =
							await tx.execute(sql`select 1 from (values ${inputs}) as input(kind,source_id,p)
 where not exists(select 1 from active_runs j where j.type=input.kind and j.source_id=input.source_id and j.parent_id is null
 and j.status in ('pending','in_progress') and j.cancel_requested_at is null
 and j.payload->>'mediaId'=input.p->>'mediaId'
 and coalesce(j.payload->>'force','false')=coalesce(input.p->>'force','false')
 and (case when input.kind in ('processMedia','auto_tagging') then
 j.payload->>'workRevision'=input.p->>'workRevision' and coalesce(j.payload->>'sourcePath','')=coalesce(input.p->>'sourcePath','')
 and coalesce(j.payload->>'skipMetadataExtraction','false')=coalesce(input.p->>'skipMetadataExtraction','false')
 else j.payload->>'vectorRevision'=input.p->>'vectorRevision' end)) limit 1`);
						if (extractRows(missing).length)
							throw new ResourceConflictError(
								"Media work cancelled or changed during admission",
							);
						return added;
					});
					inserted += rows.length;
				}

				if (!rest.length) continue;
				const query = db().insert(jobs).values(rest);
				if (options?.ignoreConflicts) {
					const rows = await query
						.onConflictDoNothing()
						.returning({ id: jobs.id });
					inserted += rows.length;
				} else {
					await query;
					inserted += rest.length;
				}
			}
			return inserted;
		},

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
									isNull(jobs.cancelRequestedAt),
									outcome.beforeStart
										? undefined
										: inArray(jobs.type, [...AUTO_RETRY_TYPES]),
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
									await output.write(
										tx,
										createJobRepository(() => tx),
									);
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
								await createJobRepository(() => tx).recordBatchChildOutcome(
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
						return jobTerminalStatusSchema.parse(finished.status);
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
					return jobTerminalStatusSchema.parse(finished.status);
				});
			} catch (error) {
				if (error === lostClaim) return null;
				throw error;
			}
		},

		async finishBatch(id) {
			return finishBatchWith(db(), id);
		},

		async createIfUnique(job, owner): Promise<Job | null> {
			if (owner) {
				return db().transaction(async (tx) => {
					await lockBatchAdmissions(tx, owner.importBatchId);
					const [producer] = await tx
						.select({ id: jobs.id })
						.from(jobs)
						.where(
							and(
								eq(jobs.id, owner.workId),
								eq(jobs.parentId, owner.importTargetId),
								eq(jobs.attemptCount, owner.attempt),
								activeClaim(owner.claimToken),
								eq(jobs.status, "in_progress"),
								isNull(jobs.cancelRequestedAt),
							),
						)
						.for("update");
					if (!producer) throw new Error("Import work no longer active");
					const targetId =
						job.type === "processMedia" &&
						job.payload &&
						typeof job.payload === "object" &&
						"mediaId" in job.payload &&
						typeof job.payload.mediaId === "string"
							? await bindImportMedia(tx, owner, job.payload.mediaId)
							: owner.importTargetId;
					const [created] = await tx
						.insert(jobs)
						.values({
							...job,
							parentId: targetId,
							payload: {
								...(typeof job.payload === "object" ? job.payload : {}),
								importTargetId: targetId,
								importBatchId: owner.importBatchId,
							},
						})
						.onConflictDoNothing()
						.returning();
					return created ? mapJob(created) : null;
				});
			}
			const work = mediaWork(job);
			if (work) {
				const admission = await admitMediaWork(db(), job, work);
				return admission.inserted ? admission.job : null;
			}
			const request = standaloneVector(job);
			if (request) {
				const admission = await admitVector(db(), job, request);
				return admission.inserted ? admission.job : null;
			}
			if (
				(job.type === "generate_thumbnail" && job.mediaSourceId) ||
				job.type === TAG_DICTIONARY_JOB
			) {
				if (job.type === "generate_thumbnail")
					generateThumbnailJobPayloadSchema.parse(job.payload);
				const [created] = await db()
					.insert(jobs)
					.values(job)
					.onConflictDoNothing()
					.returning();
				return created ? mapJob(created) : null;
			}

			const payload = job.payload;
			let mediaId: string | undefined;

			if (
				payload &&
				typeof payload === "object" &&
				"mediaId" in payload &&
				typeof (payload as { mediaId: unknown }).mediaId === "string"
			) {
				mediaId = (payload as { mediaId: string }).mediaId;
			}

			if (mediaId) {
				const [created] = await db()
					.insert(jobs)
					.values(job)
					.onConflictDoNothing()
					.returning();

				return created ? mapJob(created) : null;
			}

			return this.create(job);
		},

		async findById(id: string): Promise<Job | null> {
			const [job] = await db().select().from(jobs).where(eq(jobs.id, id));
			return job ? mapJob(job) : null;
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
			return batchParentPayloadSchema.parse(parent?.payload);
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
			return batchParentPayloadSchema.parse(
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
			const expiredLease = sql`(
				(active_runs.lease_expires_at <= statement_timestamp() AND active_runs.claim_token = (
					SELECT candidate.claim_token FROM active_runs AS candidate
					WHERE candidate.id=active_runs.id AND candidate.status='in_progress'
					  AND candidate.lease_expires_at <= statement_timestamp()
					FOR UPDATE SKIP LOCKED
				)) OR (
					active_runs.lease_expires_at IS NULL AND active_runs.claim_token IS NULL
					AND active_runs.updated_at < ${olderThan}
				)
			)`;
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
					.returning(PARENT_CONTEXT);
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

				return rows.length + cancelledRows.length + expired.length;
			});
			await reconcileStaleImportBatches(db(), olderThan);
			return recovered;
		},
	};
}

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
	const progress = batchParentPayloadSchema.safeParse(parent);
	if (!progress.success) return;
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
		progress.data.processed - oldCount(previous.processed),
	);
	const failed =
		Math.max(0, progress.data.failed - oldCount(previous.failed)) + count;
	return {
		processed,
		failed:
			progress.data.total === 0
				? failed
				: Math.min(Math.max(0, progress.data.total - processed), failed),
	};
}

/** Uses the caller's transaction so the final child and its aggregate commit together. */
async function finishBatchWith(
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
	return finished ? jobTerminalStatusSchema.parse(finished.status) : null;
}

/**
 * Allocates a UUIDv7 using the database function before a job row exists.
 * Import uploads need the job ID to determine the input file path first.
 */
export async function allocateJobId(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
): Promise<string> {
	const rows = extractRows(
		await getExecutor().execute(sql`SELECT uuidv7()::text AS id`),
	);
	const row = rows[0];
	if (
		!row ||
		typeof row !== "object" ||
		!("id" in row) ||
		typeof row.id !== "string"
	) {
		throw new Error("Failed to allocate a job ID");
	}
	return row.id;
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

function extractRows(result: unknown): unknown[] {
	if (Array.isArray(result)) {
		return result;
	}

	if (result && typeof result === "object" && "rows" in result) {
		const rows = (result as { rows: unknown }).rows;
		return Array.isArray(rows) ? rows : [];
	}

	return [];
}

function mapClaimedJob(row: unknown): Job {
	if (!row || typeof row !== "object") {
		throw new Error("Invalid claimed job row");
	}

	const raw = row as RawClaimedJob;
	return {
		id: requireString(raw.id, "id"),
		type: requireString(raw.type, "type"),
		mediaSourceId: nullableString(raw.mediaSourceId, "mediaSourceId"),
		status: requireJobStatus(raw.status),
		payload: parseJsonColumn(raw.payload, "payload"),
		result: parseJsonColumn(raw.result, "result"),
		error: nullableString(raw.error, "error"),
		createdAt: requireDate(raw.createdAt, "createdAt"),
		updatedAt: requireDate(raw.updatedAt, "updatedAt"),
		parentId: nullableString(raw.parentId, "parentId"),
		cancelRequestedAt: nullableDate(raw.cancelRequestedAt, "cancelRequestedAt"),
		cancelledAt: nullableDate(raw.cancelledAt, "cancelledAt"),
		claimToken: requireString(raw.claimToken, "claimToken"),
		leaseExpiresAt: requireDate(raw.leaseExpiresAt, "leaseExpiresAt"),
		availableAt: nullableDate(raw.availableAt, "availableAt"),
		retryCount: requireNumber(raw.retryCount, "retryCount"),
		attemptCount: nullableNumber(raw.attemptCount, "attemptCount") ?? 0,
		startedAt: nullableDate(raw.startedAt, "startedAt"),
		finishedAt: nullableDate(raw.finishedAt, "finishedAt"),
		artifactPath: nullableString(raw.artifactPath, "artifactPath"),
		artifactFileName: nullableString(raw.artifactFileName, "artifactFileName"),
		artifactContentType: nullableString(
			raw.artifactContentType,
			"artifactContentType",
		),
		artifactSize: nullableNumber(raw.artifactSize, "artifactSize"),
		artifactExpiresAt: nullableDate(raw.artifactExpiresAt, "artifactExpiresAt"),
	};
}

function requireString(value: unknown, fieldName: string): string {
	if (typeof value !== "string") {
		throw new Error(`Invalid claimed job row: ${fieldName}`);
	}
	return value;
}

function nullableString(value: unknown, fieldName: string): string | null {
	if (value === null) {
		return null;
	}
	if (typeof value !== "string") {
		throw new Error(`Invalid claimed job row: ${fieldName}`);
	}
	return value;
}

function requireJobStatus(value: unknown): Job["status"] {
	if (
		value === "pending" ||
		value === "in_progress" ||
		value === "completed" ||
		value === "failed" ||
		value === "cancelled"
	) {
		return value;
	}
	throw new Error("Invalid claimed job row: status");
}

function requireDate(value: unknown, fieldName: string): Date {
	if (value instanceof Date) {
		return value;
	}
	if (typeof value === "string") {
		const date = new Date(value);
		if (!Number.isNaN(date.getTime())) {
			return date;
		}
	}
	throw new Error(`Invalid claimed job row: ${fieldName}`);
}

function nullableDate(value: unknown, fieldName: string): Date | null {
	if (value === null || value === undefined) {
		return null;
	}
	return requireDate(value, fieldName);
}

function requireNumber(value: unknown, fieldName: string): number {
	const numberValue =
		typeof value === "number"
			? value
			: typeof value === "string" && value.trim() !== ""
				? Number(value)
				: null;
	if (numberValue === null || !Number.isFinite(numberValue)) {
		throw new Error(`Invalid claimed job row: ${fieldName}`);
	}
	return numberValue;
}

function nullableNumber(value: unknown, fieldName: string): number | null {
	if (value === null || value === undefined) {
		return null;
	}
	return requireNumber(value, fieldName);
}

function parseJsonColumn(value: unknown, fieldName: string): unknown {
	if (typeof value !== "string") {
		return value;
	}
	try {
		return JSON.parse(value);
	} catch {
		// A JSONB string is valid storage even when it is not a serialized
		// object. Let dispatch fail that row without abandoning its claimed peers.
		if (fieldName === "payload") return value;
		throw new Error(`Invalid claimed job row: ${fieldName}`);
	}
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
	const parsed = batchParentPayloadSchema.safeParse(payload);
	if (!parsed.success) {
		return null;
	}
	return {
		processed: parsed.data.processed,
		failed: parsed.data.failed,
		total: parsed.data.total,
	};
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
