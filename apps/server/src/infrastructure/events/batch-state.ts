import "@solid-imager/core/ark-config";
import { jobProgressSchema, type RunControl } from "@solid-imager/core/jobs";
import { type } from "arktype";
import { logger } from "~/infrastructure/logger";
import { readImportProgress } from "~/infrastructure/services/job-batch-targets";
import { notifyJob } from "./state-notifications";

const IMPORT_PROGRESS_INTERVAL_MS = 1000;
type PendingProgress = {
	dirty: boolean;
	timer?: ReturnType<typeof setTimeout>;
};
const pending = new Map<string, PendingProgress>();

export function clearBatchProgress(id: string) {
	const entry = pending.get(id);
	if (entry?.timer) clearTimeout(entry.timer);
	pending.delete(id);
}

type BatchRepository = Pick<RunControl, "findById">;

async function refreshImportProgress(repo: BatchRepository, id: string) {
	const current = pending.get(id);
	if (current) {
		current.dirty = true;
		return;
	}
	// Include the query itself in the window. Refresh from storage once
	// more if changes arrived while querying or during the cooldown.
	const entry: PendingProgress = { dirty: false };
	pending.set(id, entry);
	try {
		const snapshot = await readImportProgress(id);
		if (pending.get(id) === entry) return snapshot;
	} finally {
		if (pending.get(id) === entry) {
			entry.timer = setTimeout(() => {
				pending.delete(id);
				if (entry.dirty) void notifyBatchState(repo, id);
			}, IMPORT_PROGRESS_INTERVAL_MS);
			entry.timer.unref();
		}
	}
}

export async function notifyBatchState(
	repo: BatchRepository,
	id: string,
	options: { created?: boolean } = {},
) {
	try {
		const job = await repo.findById(id);
		if (
			!job ||
			options.created ||
			(job.status !== "pending" && job.status !== "in_progress")
		)
			clearBatchProgress(id);
		if (!job) return;
		if (job.status === "completed")
			return notifyJob("job-completed", {
				jobId: id,
				message: "Batch completed",
			});
		if (job.status === "failed")
			return notifyJob("job-failed", {
				jobId: id,
				error: "A batch job failed",
			});
		if (job.status === "cancelled")
			return notifyJob("job-cancelled", {
				jobId: id,
				message: "Batch cancelled",
			});
		const snapshot =
			job.type === "import_batch_parent"
				? await refreshImportProgress(repo, id)
				: { payload: job.payload, importWork: undefined };
		if (!snapshot) return;
		const progress = jobProgressSchema(snapshot.payload);
		if (progress instanceof type.errors || !progress) return;
		const { processed, total, failed, cancelled } = progress;
		notifyJob("job-progress", {
			jobId: id,
			...options,
			processed,
			total,
			failed,
			cancelled,
			...(snapshot.importWork && { importWork: snapshot.importWork }),
		});
	} catch (err) {
		logger.error({ err, jobId: id }, "Failed to notify batch state");
	}
}
