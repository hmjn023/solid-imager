import { type } from "arktype";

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
import { requireJobTransaction } from "./job-lease";

import {
	processingState,
	pending,
	leased,
	RELEASE,
	NOW,
} from "./processing-state";
const state = processingState(states);
const { key, live: LIVE } = state;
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
	const next = { ...pending(input, requestedRevision), ticketId: null };
	const row = await state.request(
		tx,
		input.mediaId,
		input.task.kind,
		next,
		sql`(${refresh === "source-change"} AND ${states.status}='in_progress') OR (${Boolean(refresh)} AND (${states.status}='ready' OR (${states.status}='failed' AND ${states.ticketId} IS NULL)))`,
	);
	if (row) return mediaProcessingStateSchema.assert(row);
	const [existing] = await tx
		.select()
		.from(states)
		.where(key(input.mediaId, input.task.kind));
	return mapState(existing);
}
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
			.set(state.ready)
			.where(current)
			.returning({ id: states.mediaId });
		if (done.length !== claims.length) throw new Error("AI ticket expired");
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
			const next = { ...leased(token), ticketId, lastError: null };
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
			return getExecutor().transaction(async (tx) => {
				const row = await state.claim(tx, kinds, poolLimit, mediaId);
				return row ? mediaProcessingClaimSchema.assert(row) : null;
			});
		},
		async replaceClaim(claim, task) {
			if (task.kind !== claim.input.task.kind) return false;
			return getExecutor().transaction(async (tx) => {
				const input = await readInput(tx, claim.input.mediaId, task);
				if (!input || revision(input) === claim.requestedRevision) return false;
				const next = { ...pending(input, revision(input)), ticketId: null };
				return state.replace(tx, claim, next);
			});
		},
		heartbeat(claim) {
			return state.heartbeat(getExecutor(), claim);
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
					if (revision(claim.input) !== claim.requestedRevision) return false;
					return state.complete(
						tx,
						claim,
						() => write(tx),
						lost,
						async () => {
							if (revision(input) === claim.requestedRevision) return true;
							await enqueue(tx, input);
							return false;
						},
					);
				});
			} catch (error) {
				if (error === lost) return false;
				throw error;
			}
		},
		fail(claim, error, retryable) {
			return state.fail(getExecutor(), claim, error, retryable);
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
			return (
				attached.length + (await state.recover(db, limit - attached.length))
			);
		},
		retry(mediaId, kind, requestedRevision) {
			return state.retry(getExecutor(), mediaId, kind, requestedRevision);
		},
	};
}
