import "@solid-imager/core/ark-config";
import {
	canRetryJob,
	canCancelJobType,
	canDeleteJob,
	type JobDto,
} from "@solid-imager/core/jobs";
import { uuidSchema } from "@solid-imager/core/primitives";
import { type } from "arktype";
import type { JobBulkAction } from "./jobs/jobs-filters";

export const jobSelectionSearchSchema = type({
	"jobId?": uuidSchema,
});

type JobSelectionCandidate = Pick<JobDto, "id" | "status"> &
	Partial<Pick<JobDto, "type" | "parentId">>;

export function getRetryableJobIds(
	jobs: readonly JobSelectionCandidate[],
): string[] {
	return jobs.filter(canRetryJob).map((job) => job.id);
}

export function canSelectJob(job: JobDto, action: JobBulkAction | null) {
	const cancellable =
		(job.status === "pending" || job.status === "in_progress") &&
		!job.cancelRequestedAt &&
		canCancelJobType(job.type, job.progress);
	switch (action) {
		case "retry":
			return canRetryJob(job);
		case "cancel":
			return cancellable;
		case "delete":
			return canDeleteJob(job);
		case null:
			return cancellable || canRetryJob(job) || canDeleteJob(job);
	}
}

export function toggleJobSelection(selected: Set<string>, id: string) {
	if (!selected.delete(id)) selected.add(id);
}

export function toggleAllJobSelection(
	selected: Set<string>,
	ids: readonly string[],
) {
	const remove = ids.every((id) => selected.has(id));
	for (const id of ids) {
		if (remove) selected.delete(id);
		else selected.add(id);
	}
}
