import { bindJsonb } from "../jsonb";
import {
	requireJobTransaction,
	activeClaim,
	jobClock,
	newLease,
} from "./job-lease";
import { ResourceConflictError } from "@solid-imager/core/errors";
import {
	type RunAdmission,
	type Job,
	type NewJob,
	isBatchParentJobType,
} from "@solid-imager/core/jobs";
import { TAG_DICTIONARY_JOB } from "@solid-imager/core/tags";
import { generateThumbnailJobPayloadSchema } from "@solid-imager/core/thumbnails";
import { isRecord } from "@solid-imager/core/utils";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { bindImportMedia, lockBatchAdmissions } from "./import-batch";
import { vectorStamp, vectorRevision } from "./vector-write";
import { activeRuns as jobs } from "../run-storage";
import { medias } from "../schema";
import {
	CCIP_MODEL,
	CCIP_EMBEDDING_VERSION,
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	embeddingExtractionPayloadSchema,
} from "@solid-imager/core/search";
import type { DrizzleExecutor } from "../types";
import { mapJob, extractRows } from "./run-mapper";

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
	const { mediaId, force } = embeddingExtractionPayloadSchema.assert(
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

export function createRunAdmission(db: () => DrizzleExecutor): RunAdmission {
	const service: RunAdmission = {
		async create(job: NewJob, transaction): Promise<Job> {
			const executor =
				transaction === undefined ? db() : requireJobTransaction(transaction);
			const work = mediaWork(job);
			if (work) return (await admitMediaWork(executor, job, work)).job;
			const request = standaloneVector(job);
			if (request) return (await admitVector(executor, job, request)).job;
			const running =
				job.status === "in_progress" &&
				!isBatchParentJobType(job.type) &&
				job.type !== "import_batch_target" &&
				job.type !== "import_batch_parent";
			const [created] = await executor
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

		async createIfUnique(job, owner, transaction): Promise<Job | null> {
			const executor =
				transaction === undefined ? db() : requireJobTransaction(transaction);
			if (owner) {
				return executor.transaction(async (tx) => {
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
				const admission = await admitMediaWork(executor, job, work);
				return admission.inserted ? admission.job : null;
			}
			const request = standaloneVector(job);
			if (request) {
				const admission = await admitVector(executor, job, request);
				return admission.inserted ? admission.job : null;
			}
			if (
				(job.type === "generate_thumbnail" && job.mediaSourceId) ||
				job.type === TAG_DICTIONARY_JOB
			) {
				if (job.type === "generate_thumbnail")
					generateThumbnailJobPayloadSchema.assert(job.payload);
				const [created] = await executor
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
				const [created] = await executor
					.insert(jobs)
					.values(job)
					.onConflictDoNothing()
					.returning();

				return created ? mapJob(created) : null;
			}

			return service.create(job, transaction);
		},
	};
	return service;
}
