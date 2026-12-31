import { jobEffects } from "../db/job-effects";
import { logger } from "../logger";
import { getExecutor, withJobExecutor } from "../db/executor";
import {
	lockBatchAdmissions,
	normalizedPayloadExpression,
	bindJsonb,
	activeClaim,
	type DrizzleExecutor,
} from "@solid-imager/db";
import { activeRuns as jobs } from "@solid-imager/db";

import { readImportBatch, type Job } from "@solid-imager/core/jobs";
import { sql, and, eq, isNull } from "drizzle-orm";
import { db } from "../db";

function currentClaim(job: Job) {
	return and(
		eq(jobs.type, job.type),
		eq(jobs.id, job.id),
		eq(jobs.attemptCount, job.attemptCount ?? 0),
		eq(jobs.status, "in_progress"),
		isNull(jobs.cancelRequestedAt),
		activeClaim(job.claimToken),
	);
}
export async function checkpointJob(job: Job, patch: Record<string, unknown>) {
	const [saved] = await getExecutor()
		.update(jobs)
		.set({
			payload: sql`${normalizedPayloadExpression()} || ${bindJsonb(patch)}`,
		})
		.where(currentClaim(job))
		.returning({ id: jobs.id });
	if (!saved) throw new Error("Job claim lost");
}
export async function lockCurrentJob(
	tx: Pick<DrizzleExecutor, "select">,
	job: Job,
) {
	const target = currentClaim(job);
	const [owner] = await tx
		.select({ id: jobs.id })
		.from(jobs)
		.where(target)
		.for("update");
	if (!owner) throw new Error("Job claim lost");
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
