import type {
	MediaProcessingClaim,
	RegionClaim,
} from "@solid-imager/core/processing";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { mediaProcessingStates, regionProcessingStates } from "../schema";
import type { DrizzleExecutor } from "../types";
import { leaseDeadline } from "./job-lease";
import { lockWorkerPool } from "./run-claims";

type Claim = MediaProcessingClaim | RegionClaim;
export const NOW = sql`clock_timestamp()`;
export const RELEASE = {
	claimToken: null,
	leaseExpiresAt: null,
	claimedAt: null,
	heartbeatAt: null,
};
const reset = {
	...RELEASE,
	status: "pending",
	attemptCount: 0,
	availableAt: NOW,
	lastError: null,
	updatedAt: NOW,
};
export function pending<Input>(input: Input, requestedRevision: string) {
	return { ...reset, input, requestedRevision };
}
export function leased(token: string | ReturnType<typeof sql>) {
	return {
		status: "in_progress",
		availableAt: null,
		claimToken: token,
		claimedAt: NOW,
		heartbeatAt: NOW,
		leaseExpiresAt: leaseDeadline,
		updatedAt: NOW,
	};
}

export function processingState(
	s: typeof mediaProcessingStates | typeof regionProcessingStates,
) {
	const media = "mediaId" in s;
	const id = media ? s.mediaId : s.regionId;
	const standalone = media ? sql`${s.ticketId} is null` : undefined;
	const key = (target: string, kind: string) =>
		and(eq(id, target), eq(s.taskKind, kind));
	const live = sql`${s.leaseExpiresAt}>clock_timestamp()`;
	function owns(c: Claim) {
		const i = c.input;
		return and(
			"task" in i ? key(i.mediaId, i.task.kind) : key(i.regionId, i.kind),
			eq(s.status, "in_progress"),
			eq(s.requestedRevision, c.requestedRevision),
			eq(s.claimToken, c.claimToken),
		);
	}
	// Check wall time after acquiring the row lock. A lock wait can outlast the lease.
	async function lock(tx: DrizzleExecutor, c: Claim) {
		const [row] = await tx.select({ id }).from(s).where(owns(c)).for("update");
		if (!row) return false;
		const [valid] = await tx
			.select({ id })
			.from(s)
			.where(and(owns(c), live));
		return Boolean(valid);
	}
	function failure(message: string, retry: boolean) {
		const again = sql`${retry} and ${s.attemptCount}<4`;
		return {
			...RELEASE,
			status: sql`case when ${again} then 'pending' else 'failed' end`,
			lastError: message,
			updatedAt: NOW,
			availableAt: sql`case when ${again} then clock_timestamp()+interval '5 seconds' * power(2,${s.attemptCount}-1)*(1+random()) end`,
		};
	}
	const ready = {
		...RELEASE,
		status: "ready",
		completedRevision: sql`${s.requestedRevision}`,
		lastError: null,
		updatedAt: NOW,
		...(media ? { ticketId: null } : {}),
	};
	async function change(
		db: DrizzleExecutor,
		c: Claim,
		patch: Parameters<ReturnType<typeof update>["set"]>[0],
	) {
		return db.transaction(async (tx) => {
			if (!(await lock(tx, c))) return false;
			const rows = await update(tx)
				.set(patch)
				.where(and(owns(c), live))
				.returning({ id });
			return rows.length === 1;
		});
	}
	function update(tx: DrizzleExecutor) {
		return tx.update(s);
	}
	return {
		key,
		live,
		ready,
		async request(
			tx: DrizzleExecutor,
			target: string,
			kind: string,
			next: ReturnType<typeof pending<Claim["input"]>>,
			refresh: SQL,
		) {
			const data = { ...next, taskKind: kind };
			const values = media
				? { ...data, mediaId: target }
				: { ...data, regionId: target };
			const [row] = await tx
				.insert(s)
				.values(values)
				.onConflictDoUpdate({
					target: [id, s.taskKind],
					set: next,
					setWhere: sql`${s.requestedRevision}<>${next.requestedRevision} or ${s.status}='unverified' or (${refresh})`,
				})
				.returning();
			return row;
		},
		async claim(
			tx: DrizzleExecutor,
			kinds: string[],
			limit?: number,
			target?: string,
		) {
			if (!kinds.length) return null;
			if (limit !== undefined) {
				if (kinds.length !== 1)
					throw new Error("A limited claim requires one task kind");
				const { busy } = await lockWorkerPool(
					tx,
					kinds[0] === "thumbnail"
						? "generate_thumbnail"
						: kinds[0] === "metadata"
							? "processMedia"
							: "auto_tagging",
				);
				if (busy >= limit) return null;
			}
			const [candidate] = await tx
				.select({ id, kind: s.taskKind })
				.from(s)
				.where(
					and(
						inArray(s.taskKind, kinds),
						target ? eq(id, target) : undefined,
						eq(s.status, "pending"),
						standalone,
						sql`${s.availableAt}<=statement_timestamp()`,
					),
				)
				.orderBy(s.availableAt, id, s.taskKind)
				.limit(1)
				.for("update", { skipLocked: true });
			if (!candidate) return null;
			const [row] = await tx
				.update(s)
				.set({
					...leased(sql`gen_random_uuid()`),
					attemptCount: sql`${s.attemptCount}+1`,
				})
				.where(key(candidate.id, candidate.kind))
				.returning();
			return { ...row, target: candidate.id };
		},
		heartbeat: (db: DrizzleExecutor, c: Claim) =>
			change(db, c, {
				heartbeatAt: NOW,
				leaseExpiresAt: leaseDeadline,
				updatedAt: NOW,
			}),
		fail: (db: DrizzleExecutor, c: Claim, message: string, retry: boolean) =>
			change(db, c, failure(message, retry)),
		replace: (
			db: DrizzleExecutor,
			c: Claim,
			next: ReturnType<typeof pending<Claim["input"]>>,
		) => change(db, c, next),
		async complete(
			tx: DrizzleExecutor,
			c: Claim,
			write: () => Promise<void>,
			lost: Error,
			validate?: () => Promise<boolean>,
		) {
			if (!(await lock(tx, c)) || (validate && !(await validate())))
				return false;
			await write();
			const rows = await tx
				.update(s)
				.set({
					...ready,
					...("task" in c.input && c.input.task.kind === "thumbnail"
						? { thumbnailToken: c.claimToken }
						: {}),
				})
				.where(and(owns(c), live))
				.returning({ id });
			if (!rows.length) throw lost;
			return true;
		},
		async recover(db: DrizzleExecutor, limit: number) {
			if (!Number.isSafeInteger(limit) || limit < 1)
				throw new RangeError("Positive recovery limit required");
			const candidates = db
				.select({ id, kind: s.taskKind })
				.from(s)
				.where(
					and(
						eq(s.status, "in_progress"),
						standalone,
						sql`${s.leaseExpiresAt}<=statement_timestamp()`,
					),
				)
				.orderBy(s.leaseExpiresAt, id, s.taskKind)
				.limit(limit)
				.for("update", { skipLocked: true });
			const rows = await db
				.update(s)
				.set(
					failure(
						media ? "Processing lease expired" : "Region lease expired",
						true,
					),
				)
				.where(sql`(${id},${s.taskKind}) in (${candidates})`)
				.returning({ id });
			return rows.length;
		},
		async retry(
			db: DrizzleExecutor,
			target: string,
			kind: string,
			revision: string,
			next?: ReturnType<typeof pending<Claim["input"]>>,
		) {
			const rows = await db
				.update(s)
				.set(next ?? reset)
				.where(
					and(
						key(target, kind),
						standalone,
						eq(s.requestedRevision, revision),
						next
							? inArray(s.status, ["failed", "unverified"])
							: eq(s.status, "failed"),
					),
				)
				.returning({ id });
			return rows.length === 1;
		},
	};
}
