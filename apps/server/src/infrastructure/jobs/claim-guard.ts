import { jobEffects } from "../db/job-effects";
import { logger } from "~/infrastructure/logger";
import { withJobExecutor } from "~/infrastructure/db/executor";
import {
	lockBatchAdmissions,
	activeClaim,
	type DrizzleExecutor,
} from "@solid-imager/db";
import { activeRuns as jobs } from "@solid-imager/db";
import { type NewJob } from "@solid-imager/db/schema";
import { readImportBatch, type Job } from "@solid-imager/core/jobs";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "~/infrastructure/db";

export async function lockCurrentJob(
	tx: Pick<DrizzleExecutor, "select">,
	job: Job,
) {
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

/** Keep remote fetches and conversion outside this short publication section. */
export async function withClaimWrite<T>(job: Job, work: () => Promise<T>) {
	const committed: Array<() => void> = [];
	const rejected: Array<() => Promise<void>> = [];
	const value = await db.transaction(async (tx) => {
		const batch = readImportBatch(job);
		if (batch) await lockBatchAdmissions(tx, batch.importBatchId);
		await lockCurrentJob(tx, job);
		try {
			const result = await jobEffects.run({ committed, rejected }, () =>
				withJobExecutor(tx, work),
			);
			await lockCurrentJob(tx, job);
			return result;
		} catch (error) {
			for (const undo of rejected.reverse())
				try {
					await undo();
				} catch (err) {
					logger.warn(
						{ err, jobId: job.id },
						"Could not undo rejected publication",
					);
				}
			throw error;
		}
	});
	for (const notify of committed)
		try {
			notify();
		} catch (err) {
			logger.warn({ err, jobId: job.id }, "Post-commit notification failed");
		}
	return value;
}
