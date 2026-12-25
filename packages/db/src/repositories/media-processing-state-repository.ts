import { type } from "arktype";
import { lockWorkerPool } from "./run-claims";
import { createHash } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { localConnectionSchema } from "@solid-imager/core/sources";
import {
	mediaProcessingClaimSchema,
	mediaProcessingStateSchema,
	mediaTaskInputSchema,
	mediaTaskSchema,
	serializeMediaTaskInput,
	type MediaTask,
	type MediaTaskInput,
	type MediaProcessingClaim,
	type IMediaProcessingStateRepository,
} from "@solid-imager/core/processing";
import {
	mediaProcessingStates as states,
	medias,
	mediaSources,
} from "../schema";
import type { DrizzleExecutor } from "../types";
import { lockTagNames } from "./tag-migration";
import { vectorStamp } from "./vector-write";
import { leaseDeadline, requireJobTransaction } from "./job-lease";

const NOW = sql`clock_timestamp()`;
const RELEASE = {
	claimToken: null,
	claimedAt: null,
	heartbeatAt: null,
	leaseExpiresAt: null,
};
const MAX_ATTEMPTS = 4;
const key = (mediaId: string, kind: string) =>
	and(eq(states.mediaId, mediaId), eq(states.taskKind, kind));

function revision(input: MediaTaskInput) {
	return createHash("sha256")
		.update(serializeMediaTaskInput(input))
		.digest("hex");
}
function mapState(row: typeof states.$inferSelect) {
	return mediaProcessingStateSchema.assert({
		input: row.input,
		status: row.status,
		ticketId: row.ticketId,
		requestedRevision: row.requestedRevision,
		completedRevision: row.completedRevision,
		claimToken: row.claimToken,
		claimedAt: row.claimedAt,
		heartbeatAt: row.heartbeatAt,
		leaseExpiresAt: row.leaseExpiresAt,
		attemptCount: row.attemptCount,
		availableAt: row.availableAt,
		lastError: row.lastError,
		updatedAt: row.updatedAt,
	});
}

// Match cascade deletion order: source, media, processing state. Recheck membership under lock.
async function readInputs(tx: DrizzleExecutor, ids: string[], task: MediaTask) {
	const [source] = await tx
		.select({
			id: mediaSources.id,
			type: mediaSources.type,
			connection: mediaSources.connectionInfo,
		})
		.from(mediaSources)
		.where(
			sql`${mediaSources.id}=(select ${medias.mediaSourceId} from ${medias} where ${medias.id}=${ids[0]})`,
		)
		.for("share");
	if (source?.type !== "local") return [];
	const rows = await tx
		.select({
			mediaId: medias.id,
			sourceId: medias.mediaSourceId,
			filePath: medias.filePath,
			mediaType: medias.mediaType,
			fileSize: medias.fileSize,
			modifiedAtEpoch: vectorStamp,
		})
		.from(medias)
		.where(and(inArray(medias.id, ids), eq(medias.mediaSourceId, source.id)))
		.orderBy(medias.id)
		.for("update");
	const sourcePath = localConnectionSchema.assert(source.connection).path;
	return rows.map((media) =>
		mediaTaskInputSchema.assert({
			...media,
			sourcePath,
			task,
		}),
	);
}

async function readInput(tx: DrizzleExecutor, id: string, task: MediaTask) {
	return (await readInputs(tx, [id], task))[0] ?? null;
}

async function enqueue(
	tx: DrizzleExecutor,
	input: MediaTaskInput,
	refresh: boolean | "source-change" = false,
) {
	const requestedRevision = revision(input);
	const next = {
		ticketId: null,
		input,
		requestedRevision,
		status: "pending",
		attemptCount: 0,
		availableAt: NOW,
		lastError: null,
		updatedAt: NOW,
		...RELEASE,
	};
	const [row] = await tx
		.insert(states)
		.values({ mediaId: input.mediaId, taskKind: input.task.kind, ...next })
		.onConflictDoUpdate({
			target: [states.mediaId, states.taskKind],
			set: next,
			setWhere: sql`${states.requestedRevision} <> ${requestedRevision} OR ${states.status}='unverified' OR (${refresh === "source-change"} AND ${states.status}='in_progress') OR (${Boolean(refresh)} AND (${states.status}='ready' OR (${states.status}='failed' AND ${states.ticketId} IS NULL)))`,
		})
		.returning();
	if (row) return mapState(row);
	const [existing] = await tx
		.select()
		.from(states)
		.where(key(input.mediaId, input.task.kind));
	return mapState(existing);
}
function owns(claim: MediaProcessingClaim) {
	return and(
		key(claim.input.mediaId, claim.input.task.kind),
		eq(states.status, "in_progress"),
		eq(states.requestedRevision, claim.requestedRevision),
		eq(states.claimToken, claim.claimToken),
	);
}
async function lockClaim(tx: DrizzleExecutor, claim: MediaProcessingClaim) {
	const [locked] = await tx
		.select({ id: states.mediaId })
		.from(states)
		.where(owns(claim))
		.for("update");
	return locked;
}
const LIVE = sql`${states.leaseExpiresAt} > clock_timestamp()`;
const EXPIRED = sql`${states.leaseExpiresAt} <= statement_timestamp()`;
// Lock in the same order as complete(). Recheck ticket, revision and
// expiry after the batched writes. Any mismatch rolls the whole group back.
export async function lockAiTickets(
	tx: DrizzleExecutor,
	claims: MediaProcessingClaim[],
) {
	const { task } = claims[0].input;
	if (task.kind !== "tagging" && task.kind !== "ccip")
		throw new Error("Unexpected AI task");
	if (task.kind === "tagging") await lockTagNames(tx, true);
	const ids = claims.map((c) => c.input.mediaId);
	const inputs = await readInputs(tx, ids, task);
	const byId = new Map(inputs.map((input) => [input.mediaId, revision(input)]));
	if (
		claims.some(
			(c) =>
				byId.get(c.input.mediaId) !== c.requestedRevision ||
				revision(c.input) !== c.requestedRevision,
		)
	)
		throw new Error("AI input changed");
	const keys = sql.join(
		claims.map(
			(c) =>
				sql`(${c.input.mediaId}::uuid,${c.ticketId}::uuid,${c.claimToken}::uuid,${c.requestedRevision})`,
		),
		sql`,`,
	);
	const current = and(
		eq(states.taskKind, task.kind),
		eq(states.status, "in_progress"),
		LIVE,
		sql`(${states.mediaId},${states.ticketId},${states.claimToken},${states.requestedRevision}) IN (${keys})`,
	);
	const locked = await tx
		.select({ id: states.mediaId })
		.from(states)
		.where(current)
		.orderBy(states.mediaId)
		.for("update");
	if (locked.length !== claims.length) throw new Error("AI ticket lost");
	return async () => {
		const done = await tx
			.update(states)
			.set({
				...RELEASE,
				status: "ready",
				ticketId: null,
				completedRevision: states.requestedRevision,
				lastError: null,
				updatedAt: NOW,
			})
			.where(current)
			.returning({ id: states.mediaId });
		if (done.length !== claims.length) throw new Error("AI ticket expired");
	};
}

function failure(error: string, retryable: boolean) {
	const retry = sql`${retryable} AND ${states.attemptCount}<${MAX_ATTEMPTS}`;
	return {
		...RELEASE,
		updatedAt: NOW,
		lastError: error,
		status: sql`CASE WHEN ${retry} THEN 'pending' ELSE 'failed' END`,
		availableAt: sql`CASE WHEN ${retry} THEN clock_timestamp()+interval '5 seconds' * power(2,${states.attemptCount}-1) * (1+random()) END`,
	};
}

export function createMediaProcessingStateRepository(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
): IMediaProcessingStateRepository {
	return {
		async request(mediaId, task, transaction, refresh) {
			const spec = mediaTaskSchema.assert(task);
			const request = async (tx: DrizzleExecutor) => {
				const input = await readInput(tx, mediaId, spec);
				if (!input) throw new Error("Local media required for processing");
				return enqueue(tx, input, refresh);
			};
			return transaction === undefined
				? getExecutor().transaction(request)
				: request(requireJobTransaction(transaction));
		},
		async hasDue() {
			const [row] = await getExecutor()
				.select({ id: states.mediaId })
				.from(states)
				.where(
					and(
						eq(states.status, "pending"),
						sql`${states.ticketId} is null and ${states.availableAt}<=statement_timestamp()`,
					),
				)
				.limit(1);
			return !!row;
		},
		async backfill(items, transaction) {
			if (!items.length) return;
			const tx: DrizzleExecutor = requireJobTransaction(transaction);
			const rows = await tx
				.select({
					mediaId: medias.id,
					sourceId: medias.mediaSourceId,
					filePath: medias.filePath,
					mediaType: medias.mediaType,
					fileSize: medias.fileSize,
					modifiedAtEpoch: vectorStamp,
					connection: mediaSources.connectionInfo,
				})
				.from(medias)
				.innerJoin(mediaSources, eq(medias.mediaSourceId, mediaSources.id))
				.where(
					and(
						inArray(
							medias.id,
							items.map((item) => item.mediaId),
						),
						eq(mediaSources.type, "local"),
					),
				)
				.orderBy(medias.id)
				.for("share");
			const byId = new Map(rows.map((row) => [row.mediaId, row]));
			const entries = items.flatMap(({ mediaId, task }) => {
				const row = byId.get(mediaId);
				if (!row) return [];
				const { connection, ...media } = row;
				const source = localConnectionSchema(connection);
				if (source instanceof type.errors) return [];
				const input = mediaTaskInputSchema.assert({
					...media,
					sourcePath: source.path,
					task,
				});
				return [
					{
						mediaId,
						taskKind: task.kind,
						input,
						status: "unverified",
						requestedRevision: revision(input),
						availableAt: null,
					},
				];
			});
			if (entries.length)
				await tx.insert(states).values(entries).onConflictDoNothing();
		},
		async claimTicket(mediaId, tasks, ticketId, token, transaction) {
			if (!tasks.length) return [];
			const tx: DrizzleExecutor = requireJobTransaction(transaction);
			const snapshot = await readInput(tx, mediaId, tasks[0]);
			if (!snapshot) throw new Error("Local media required for processing");
			const next = {
				ticketId,
				status: "in_progress",
				availableAt: null,
				claimToken: token,
				claimedAt: NOW,
				heartbeatAt: NOW,
				leaseExpiresAt: leaseDeadline,
				lastError: null,
				updatedAt: NOW,
			};
			const rows = await tx
				.insert(states)
				.values(
					tasks.map((task) => {
						const input = { ...snapshot, task };
						return {
							...next,
							mediaId,
							taskKind: task.kind,
							input,
							requestedRevision: revision(input),
							attemptCount: 1,
						};
					}),
				)
				.onConflictDoUpdate({
					target: [states.mediaId, states.taskKind],
					set: {
						...next,
						input: sql`excluded.input`,
						requestedRevision: sql`excluded.requested_revision`,
						attemptCount: sql`case when ${states.ticketId}=${ticketId} and ${states.requestedRevision}=excluded.requested_revision then ${states.attemptCount}+1 else 1 end`,
					},
					setWhere: sql`${states.status}<>'in_progress' or ${states.ticketId}=${ticketId} or ${states.leaseExpiresAt} <= clock_timestamp() or ${states.requestedRevision}<>excluded.requested_revision`,
				})
				.returning();
			if (rows.length !== tasks.length) return null;
			// RETURNING does not guarantee input order.
			return tasks.map((task) => {
				const row = rows.find((item) => item.taskKind === task.kind);
				if (!row) throw new Error("Missing claimed media task");
				return mediaProcessingClaimSchema.assert(mapState(row));
			});
		},
		async list(mediaId) {
			return (
				await getExecutor()
					.select()
					.from(states)
					.where(eq(states.mediaId, mediaId))
					.orderBy(asc(states.taskKind))
			).map(mapState);
		},
		async claim(kinds, poolLimit, mediaId) {
			if (!kinds.length) return null;
			return getExecutor().transaction(async (tx) => {
				if (poolLimit !== undefined) {
					const first = kinds[0];
					if (kinds.length !== 1)
						throw new Error("A limited claim requires one task kind");
					const { busy } = await lockWorkerPool(
						tx,
						first === "thumbnail"
							? "generate_thumbnail"
							: first === "metadata"
								? "processMedia"
								: "auto_tagging",
					);
					if (busy >= poolLimit) return null;
				}
				const [candidate] = await tx
					.select({ id: states.mediaId, kind: states.taskKind })
					.from(states)
					.where(
						and(
							inArray(states.taskKind, kinds),
							mediaId ? eq(states.mediaId, mediaId) : undefined,
							eq(states.status, "pending"),
							sql`${states.ticketId} is null`,
							sql`${states.availableAt}<=statement_timestamp()`,
						),
					)
					.orderBy(states.availableAt, states.mediaId, states.taskKind)
					.limit(1)
					.for("update", { skipLocked: true });
				if (!candidate) return null;
				const [row] = await tx
					.update(states)
					.set({
						status: "in_progress",
						claimToken: sql`gen_random_uuid()`,
						claimedAt: NOW,
						heartbeatAt: NOW,
						leaseExpiresAt: leaseDeadline,
						attemptCount: sql`${states.attemptCount}+1`,
						availableAt: null,
						updatedAt: NOW,
					})
					.where(key(candidate.id, candidate.kind))
					.returning();
				return mediaProcessingClaimSchema.assert(mapState(row));
			});
		},
		async replaceClaim(claim, task) {
			if (task.kind !== claim.input.task.kind) return false;
			return getExecutor().transaction(async (tx) => {
				const input = await readInput(tx, claim.input.mediaId, task);
				if (!input || !(await lockClaim(tx, claim))) return false;
				const [live] = await tx
					.select({ id: states.mediaId })
					.from(states)
					.where(and(owns(claim), LIVE));
				if (!live || revision(input) === claim.requestedRevision) return false;
				await enqueue(tx, input);
				return true;
			});
		},
		async heartbeat(claim) {
			return getExecutor().transaction(async (tx) => {
				if (!(await lockClaim(tx, claim))) return false;
				const rows = await tx
					.update(states)
					.set({
						heartbeatAt: NOW,
						leaseExpiresAt: leaseDeadline,
						updatedAt: NOW,
					})
					.where(and(owns(claim), LIVE))
					.returning({ id: states.mediaId });
				return rows.length === 1;
			});
		},
		async complete(claim, write) {
			const lost = new Error(
				"Media processing lease expired during publication",
			);
			try {
				return await getExecutor().transaction(async (tx) => {
					if (
						claim.input.task.kind === "metadata" ||
						claim.input.task.kind === "tagging"
					)
						await lockTagNames(tx, true);
					const input = await readInput(
						tx,
						claim.input.mediaId,
						claim.input.task,
					);
					if (!input) return false;
					const locked = await lockClaim(tx, claim);
					if (!locked) return false;
					if (revision(claim.input) !== claim.requestedRevision) return false;
					const [live] = await tx
						.select({ id: states.mediaId })
						.from(states)
						.where(and(owns(claim), LIVE));
					if (!live) return false;
					if (revision(input) !== claim.requestedRevision) {
						await enqueue(tx, input);
						return false;
					}
					await write(tx);
					const rows = await tx
						.update(states)
						.set({
							...RELEASE,
							status: "ready",
							...(claim.input.task.kind === "thumbnail"
								? { thumbnailToken: claim.claimToken }
								: {}),
							ticketId: null,
							completedRevision: claim.requestedRevision,
							lastError: null,
							updatedAt: NOW,
						})
						.where(and(owns(claim), LIVE))
						.returning({ id: states.mediaId });
					if (!rows.length) throw lost;
					return true;
				});
			} catch (error) {
				if (error === lost) return false;
				throw error;
			}
		},
		async fail(claim, error, retryable) {
			return getExecutor().transaction(async (tx) => {
				if (!(await lockClaim(tx, claim))) return false;
				const rows = await tx
					.update(states)
					.set(failure(error, retryable))
					.where(and(owns(claim), LIVE))
					.returning({ id: states.mediaId });
				return rows.length === 1;
			});
		},
		async recoverExpired(limit) {
			if (!Number.isSafeInteger(limit) || limit < 1)
				throw new RangeError("Positive recovery limit required");
			const db = getExecutor();
			// A parent owns retries and cancellation. Never promote an abandoned child to standalone work.
			const abandoned = db
				.select({ mediaId: states.mediaId, taskKind: states.taskKind })
				.from(states)
				.where(
					and(
						sql`${states.ticketId} is not null`,
						sql`((${states.status}='in_progress' and ${EXPIRED}) or ${states.status}='pending')`,
						// A different worker may sweep stages before the owning job is requeued.
						sql`not exists(select 1 from active_runs j where j.id=${states.ticketId} and j.status in ('pending','in_progress'))`,
					),
				)
				.orderBy(states.leaseExpiresAt, states.mediaId, states.taskKind)
				.limit(limit)
				.for("update", { skipLocked: true });
			const attached = await db
				.update(states)
				.set({
					...RELEASE,
					status: "failed",
					lastError: "Parent attempt ended",
					availableAt: null,
					updatedAt: NOW,
				})
				.where(sql`(${states.mediaId},${states.taskKind}) in (${abandoned})`)
				.returning({ id: states.mediaId });
			if (attached.length === limit) return limit;
			const candidates = db
				.select({ mediaId: states.mediaId, taskKind: states.taskKind })
				.from(states)
				.where(
					and(
						eq(states.status, "in_progress"),
						sql`${states.ticketId} is null`,
						EXPIRED,
					),
				)
				.orderBy(states.leaseExpiresAt, states.mediaId, states.taskKind)
				.limit(limit - attached.length)
				.for("update", { skipLocked: true });
			const rows = await db
				.update(states)
				.set(failure("Processing lease expired", true))
				.where(sql`(${states.mediaId},${states.taskKind}) in (${candidates})`)
				.returning({ id: states.mediaId });
			return rows.length + attached.length;
		},
		async retry(mediaId, kind, requestedRevision) {
			const rows = await getExecutor()
				.update(states)
				.set({
					status: "pending",
					attemptCount: 0,
					lastError: null,
					availableAt: NOW,
					updatedAt: NOW,
				})
				.where(
					and(
						key(mediaId, kind),
						eq(states.status, "failed"),
						sql`${states.ticketId} is null`,
						eq(states.requestedRevision, requestedRevision),
					),
				)
				.returning({ id: states.mediaId });
			return rows.length === 1;
		},
	};
}
