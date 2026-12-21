import { jobClock } from "./job-lease";
import { activeRuns } from "../run-storage";
import { and, eq, sql } from "drizzle-orm";
import { sourceSyncRuns as runs, sourceChanges as dirty } from "../schema";
import type { DrizzleExecutor } from "../types";

const deadline = sql`clock_timestamp()+interval '2 minutes'`;
export async function recordSourceChange(
	db: DrizzleExecutor,
	sourceId: string,
	filePath: string,
	operation: typeof dirty.$inferInsert.operation,
) {
	return db.transaction(async (tx) => {
		// Serializing generation allocation on the source row also orders commits.
		const [{ generation: revision }] = await tx
			.insert(runs)
			.values({ sourceId, generation: 1n })
			.onConflictDoUpdate({
				target: runs.sourceId,
				set: { generation: sql`${runs.generation}+1` },
			})
			.returning({ generation: runs.generation });
		const [change] = await tx
			.insert(dirty)
			.values({ sourceId, filePath, operation, revision })
			.onConflictDoUpdate({
				target: [dirty.sourceId, dirty.filePath],
				set: { revision, operation },
			})
			.returning();
		return change;
	});
}
export async function claimSourceSync(db: DrizzleExecutor, sourceId: string) {
	return db.transaction(async (tx) => {
		const [gate] = await tx
			.select({ sourceId: runs.sourceId })
			.from(runs)
			.where(
				and(
					eq(runs.sourceId, sourceId),
					sql`(${runs.claimToken} is null or ${runs.leaseExpiresAt}<=clock_timestamp())`,
				),
			)
			.for("update");
		if (!gate) return null;
		// A transfer may have committed while we were waiting. Take a fresh snapshot.
		const [transfer] = await tx
			.select({ id: sql<string>`id` })
			.from(sql`active_runs`)
			.where(
				sql`source_id=${sourceId} and type in ('source_export','source_restore') and status='in_progress'`,
			)
			.limit(1);
		if (transfer) return null;
		const claimToken = crypto.randomUUID();
		const [row] = await tx
			.update(runs)
			.set({ claimToken, target: runs.generation, leaseExpiresAt: deadline })
			.where(eq(runs.sourceId, sourceId))
			.returning({ target: runs.target });
		return { sourceId, claimToken, target: row.target };
	});
}
type Claim = NonNullable<Awaited<ReturnType<typeof claimSourceSync>>>;
function owner(c: Claim) {
	return and(
		eq(runs.sourceId, c.sourceId),
		eq(runs.claimToken, c.claimToken),
		eq(runs.target, c.target),
		// As in activeClaim, a lock wait can outlast the lease without changing the row.
		sql`EXISTS (
			WITH lease AS MATERIALIZED (
				SELECT locked.lease_expires_at FROM source_sync_runs AS locked
				WHERE locked.source_id = ${runs.sourceId}
					AND locked.claim_token = ${c.claimToken}
				FOR UPDATE
			)
			SELECT 1 FROM lease WHERE lease_expires_at > clock_timestamp()
		)`,
	);
}
// The scan timer renews the lease. Check ownership between registration
// waves without rewriting the source row, and sample only the parent counters.
export async function registrationProgress(
	db: DrizzleExecutor,
	c: Claim,
	batchId: string,
) {
	const stale = sql<boolean>`${activeRuns.updatedAt} < ${jobClock} - interval '1 minute'`;
	const [row] = await db
		.select({
			processed: sql<number>`coalesce((${activeRuns.payload}->>'processed')::int,0)`,
			stale,
		})
		.from(runs)
		.leftJoin(activeRuns, eq(activeRuns.id, batchId))
		.where(owner(c));
	if (!row) throw new Error("Directory sync lease lost");
	if (row.stale) {
		await db
			.update(activeRuns)
			.set({ updatedAt: jobClock })
			.where(
				and(
					eq(activeRuns.id, batchId),
					eq(activeRuns.status, "in_progress"),
					stale,
				),
			);
	}
	return row.processed;
}

export async function renewSourceSync(tx: DrizzleExecutor, c: Claim) {
	const [row] = await tx
		.update(runs)
		.set({ leaseExpiresAt: deadline })
		.where(owner(c))
		.returning({ id: runs.sourceId });
	if (!row) throw new Error("Directory sync lease lost");
}
export async function finishSourceSync(
	db: DrizzleExecutor,
	c: Claim,
	success: boolean,
) {
	return db.transaction(async (tx) => {
		const [row] = await tx
			.update(runs)
			.set({
				claimToken: null,
				leaseExpiresAt: null,
				...(success ? { completed: c.target } : {}),
			})
			.where(owner(c))
			.returning({ id: runs.sourceId });
		if (!row) throw new Error("Directory sync lease lost");
		// Full scan covers every path at or below the claimed generation. A later
		// delete/recreate replaces the revision, even if the marker ID is unchanged.
		if (success)
			await tx.execute(sql`with covered as (select id,revision from source_sync_changes where source_id=${c.sourceId} and revision<=${c.target})
 delete from source_sync_changes d using covered c where d.id=c.id and d.revision=c.revision`);
	});
}
