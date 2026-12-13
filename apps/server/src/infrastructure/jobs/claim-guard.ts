import { activeClaim, type DrizzleExecutor } from "@solid-imager/db";
import { jobs, type NewJob } from "@solid-imager/db/schema";
import type { Job } from "@solid-imager/core/jobs";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "~/infrastructure/db";

export async function lockCurrentJob(tx: DrizzleExecutor, job: Job) {
	const target = and(
		eq(jobs.type, job.type),
		eq(jobs.id, job.id),
		eq(jobs.attemptCount, job.attemptCount ?? 0),
		eq(jobs.status, "in_progress"),
		isNull(jobs.cancelRequestedAt),
		activeClaim(job.claimToken),
	);
	const [owner] = await tx
		.select({ id: jobs.id })
		.from(jobs)
		.where(target)
		.for("update");
	if (!owner) throw new Error("Job claim lost");
}

/** A dispatched page is a resumable checkpoint. Reject a stale producer even
 * if the worker has not yet observed a rejected heartbeat. */
export async function insertDispatchPage(job: Job, children: NewJob[]) {
	await db.transaction(async (tx) => {
		await lockCurrentJob(tx, job);
		await tx.insert(jobs).values(children);
		await lockCurrentJob(tx, job);
	});
}
