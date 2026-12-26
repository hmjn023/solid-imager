import {
	type DrizzleExecutor,
	claimSourceSync,
	renewSourceSync,
	registrationProgress,
	finishSourceSync,
	recordSourceChange,
} from "@solid-imager/db";
import { sourceChanges } from "@solid-imager/db/schema";
import { and, eq, lte } from "drizzle-orm";
import { db } from "~/infrastructure/db";
import { withJobExecutor } from "~/infrastructure/db/executor";
import { logger } from "~/infrastructure/logger";

export function markSourcePath(
	sourceId: string,
	path: string,
	operation: "upsert" | "delete",
) {
	return recordSourceChange(db, sourceId, path, operation);
}
export type PathChange = Pick<
	typeof sourceChanges.$inferSelect,
	"id" | "revision" | "filePath"
>;

// A newer event can reuse the same row while registration is in flight.
export async function acknowledgeSourceChange(
	change: PathChange,
	executor: DrizzleExecutor = db,
) {
	await executor
		.delete(sourceChanges)
		.where(
			and(
				eq(sourceChanges.id, change.id),
				eq(sourceChanges.revision, change.revision),
			),
		);
}

// Reading metadata can outlive the event. Fence publication against a newer
// revision of this path and against a full scan that already consumed it.
export async function applySourceChange(
	change: PathChange,
	work: () => Promise<void>,
	scan?: Scan,
) {
	return db.transaction(async (tx) => {
		if (scan) await renewSourceSync(tx, scan.claim);
		const [current] = await tx
			.select({ id: sourceChanges.id })
			.from(sourceChanges)
			.where(
				and(
					eq(sourceChanges.id, change.id),
					eq(sourceChanges.revision, change.revision),
				),
			)
			.for("update");
		if (!current) return false;
		await withJobExecutor(tx, work);
		// Both watchers and scans must consume the revision with their writes.
		await acknowledgeSourceChange(change, tx);
		return true;
	});
}
export async function beginScan(sourceId: string) {
	const claim = await claimSourceSync(db, sourceId);
	if (!claim) return null;
	const renew = () => renewSourceSync(db, claim);
	const timer = setInterval(() => {
		void renew().catch((err) =>
			logger.warn({ err, sourceId }, "Directory sync heartbeat failed"),
		);
	}, 30000);
	return {
		claim,
		stop: () => clearInterval(timer),
		dirtyPaths: () =>
			db
				.select({
					id: sourceChanges.id,
					revision: sourceChanges.revision,
					filePath: sourceChanges.filePath,
				})
				.from(sourceChanges)
				.where(
					and(
						eq(sourceChanges.sourceId, sourceId),
						lte(sourceChanges.revision, claim.target),
					),
				),
		renew,
		registrationProgress: (id: string) => registrationProgress(db, claim, id),
		persist: (
			status: "idle" | "syncing" | "error",
			work: () => Promise<void>,
		) =>
			db.transaction(async (tx) => {
				if (status === "syncing") await renewSourceSync(tx, claim);
				else await finishSourceSync(tx, claim, status === "idle");
				await withJobExecutor(tx, work);
			}),
		guarded: (work: () => Promise<void>) =>
			db.transaction(async (tx) => {
				await renewSourceSync(tx, claim);
				await withJobExecutor(tx, work);
			}),
	};
}
export type Scan = NonNullable<Awaited<ReturnType<typeof beginScan>>>;
