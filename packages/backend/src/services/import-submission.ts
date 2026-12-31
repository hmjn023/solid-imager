import { JobExecution } from "../jobs/job-execution";
import { claimSubmissions } from "@solid-imager/db";
import { importWorkOwner } from "@solid-imager/core/jobs";
import { notifyBatchState } from "../events/batch-state";

import path from "node:path";
import { eq } from "drizzle-orm";
import { createImportBatch, sealImportScan } from "@solid-imager/db";
import {
	type JobOutput,
	type ImportWorkOwner,
	type Job,
} from "@solid-imager/core/jobs";
import { db } from "../db";
import { activeRuns as jobs } from "@solid-imager/db";

import { getExecutor } from "../db/executor";
import { DrizzleTransactionManager } from "../db/transaction-manager";
import { JobRepository } from "../db/repositories";
import { notifyJob } from "../events/state-notifications";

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

// Claim only the files that can start now. RETURNING order is unspecified;
// each file still has an independent token and completion transaction.
export async function claimDirectoryRegistrations(
	sourceId: string,
	ids: string[],
) {
	const rows = await claimSubmissions(db, sourceId, ids, "import_register");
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
	submit: (
		owner: ImportWorkOwner,
		reservation: Job,
		output: JobOutput,
	) => Promise<T>,
) {
	const [reservation] = await claimSubmissions(db, sourceId, [id], type);
	return runClaimedSubmission(reservation, submit);
}

async function runClaimedSubmission<T>(
	reservation: Job | undefined,
	submit: (
		owner: ImportWorkOwner,
		reservation: Job,
		output: JobOutput,
	) => Promise<T>,
) {
	if (!reservation) throw new Error("Import reservation unavailable");
	const owner = importWorkOwner(reservation);
	if (!owner) throw new Error("Import reservation unavailable");
	let result: { value: T } | { error: unknown } | undefined;
	let committed = false;
	const execution = new JobExecution(
		JobRepository,
		async (job, signal, output) => {
			try {
				signal.throwIfAborted();
				const value = await submit(owner, job, output);
				result = { value };
				return value &&
					typeof value === "object" &&
					"success" in value &&
					value.success === false
					? { skipped: true }
					: null;
			} catch (error) {
				result = { error };
				throw new Error("Import submission failed");
			}
		},
		{
			settled(status) {
				committed = status === "completed";
			},
		},
	);
	await execution.run([reservation]);
	if (result && "error" in result) throw result.error;
	if (!committed || !result)
		throw new Error("Import reservation no longer active");
	return result.value;
}

export async function finishDirectoryImport(id: string, interrupted = false) {
	await sealImportScan(db, eq(jobs.id, id), interrupted);
	await notifyBatchState(JobRepository, id);
}
