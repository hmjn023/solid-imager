import { notifyBatchState } from "~/infrastructure/events/batch-state";
import { logger } from "~/infrastructure/logger";
import path from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
	jobClock,
	newLease,
	createImportBatch,
	sealImportScan,
} from "@solid-imager/db";
import {
	readImportBatch,
	type ImportWorkOwner,
	type Job,
} from "@solid-imager/core/jobs";
import { db } from "~/infrastructure/db";
import { activeRuns as jobs } from "@solid-imager/db";

import { getExecutor } from "~/infrastructure/db/executor";
import { DrizzleTransactionManager } from "~/infrastructure/db/transaction-manager";
import { JobRepository } from "~/infrastructure/db/repositories";
import { notifyJob } from "~/infrastructure/events/state-notifications";

type SubmissionType = "import_upload" | "import_register";

export async function reserveImportFiles(
	sourceId: string,
	labels: string[],
	type: SubmissionType,
	scan?: { id: string; firstPage: boolean },
) {
	const reservations = labels.map(() => crypto.randomUUID());
	const batch = await DrizzleTransactionManager.transaction((tx) =>
		createImportBatch(
			getExecutor(tx),
			sourceId,
			labels.map((label, i) => ({
				label: path.win32.basename(label),
				work: {
					type,
					id: reservations[i],
					payload: type === "import_register" ? { relativePath: label } : {},
				},
			})),
			scan?.id,
		),
	);
	if (!scan || scan.firstPage)
		notifyJob("job-progress", {
			jobId: batch.id,
			created: true,
			processed: 0,
			total: labels.length,
		});
	return { jobId: batch.id, reservations };
}

async function claimSubmissions(
	sourceId: string,
	ids: string[],
	type: SubmissionType,
) {
	return db
		.update(jobs)
		.set({
			status: "in_progress",
			attemptCount: sql`attempt_count + 1`,
			...newLease,
			startedAt: jobClock,
			updatedAt: jobClock,
		})
		.where(
			and(
				inArray(jobs.id, ids),
				eq(jobs.type, type),
				eq(jobs.mediaSourceId, sourceId),
				eq(jobs.status, "pending"),
				sql`(payload->>'retrySubmission' IS DISTINCT FROM 'true' OR payload->>'awaitingFile'='true')`,
			),
		)
		.returning();
}

// Claim only the files that can start now. RETURNING order is unspecified;
// each file still has an independent token and completion transaction.
export async function claimDirectoryRegistrations(
	sourceId: string,
	ids: string[],
) {
	const rows = await claimSubmissions(sourceId, ids, "import_register");
	const byId = new Map(rows.map((row) => [row.id, row]));
	return <T>(id: string, submit: (owner: ImportWorkOwner) => Promise<T>) => {
		const reservation = byId.get(id);
		byId.delete(id);
		return runClaimedSubmission(reservation, submit);
	};
}

export async function runImportSubmission<T>(
	sourceId: string,
	id: string,
	type: SubmissionType,
	submit: (owner: ImportWorkOwner, reservation: Job) => Promise<T>,
) {
	const [reservation] = await claimSubmissions(sourceId, [id], type);
	return runClaimedSubmission(reservation, submit);
}

async function runClaimedSubmission<T>(
	reservation: typeof jobs.$inferSelect | undefined,
	submit: (owner: ImportWorkOwner, reservation: Job) => Promise<T>,
) {
	if (!reservation) throw new Error("Import reservation unavailable");
	const { id, type } = reservation;
	const context = readImportBatch(reservation);
	if (!context) throw new Error("Import reservation unavailable");
	const owner = {
		...context,
		workId: id,
		claimToken: reservation.claimToken,
		attempt: reservation.attemptCount,
	};
	// A large upload may spend hours sending files from its reserved list.
	// Renew the root while any client is still actively using its reservations.
	const renew = async () => {
		if (!(await JobRepository.renewLease(id, owner.attempt, owner.claimToken)))
			throw new Error("Import reservation no longer active");
		await db
			.update(jobs)
			.set({ updatedAt: jobClock })
			.where(
				and(
					eq(jobs.id, context.importBatchId),
					eq(jobs.status, "in_progress"),
					sql`updated_at < ${jobClock} - interval '1 minute'`,
				),
			);
	};
	const heartbeat = setInterval(
		() => {
			void renew().catch((err) =>
				logger.error({ err, jobId: id }, "Failed to renew import reservation"),
			);
		},
		5 * 60 * 1000,
	);
	let result: T;
	try {
		// The atomic claim just issued a fresh lease. Directory scans check
		// their parent between waves; uploads may resume an older batch.
		if (type === "import_upload") await renew();
		result = await submit(owner, reservation);
	} catch (error) {
		const status = await JobRepository.finishAttempt(
			id,
			owner.attempt,
			{
				status: "failed",
				error: "Import submission failed",
			},
			owner.claimToken,
		);
		if (status) await notifyBatchState(JobRepository, context.importBatchId);
		throw error;
	} finally {
		clearInterval(heartbeat);
	}
	const status = await JobRepository.finishAttempt(
		id,
		owner.attempt,
		{
			status: "completed",
			result:
				result &&
				typeof result === "object" &&
				"success" in result &&
				result.success === false
					? { skipped: true }
					: null,
		},
		owner.claimToken,
	);
	if (status) await notifyBatchState(JobRepository, context.importBatchId);
	if (status !== "completed")
		throw new Error("Import reservation no longer active");
	return result;
}

export async function finishDirectoryImport(id: string, interrupted = false) {
	await sealImportScan(db, eq(jobs.id, id), interrupted);
	await notifyBatchState(JobRepository, id);
}
