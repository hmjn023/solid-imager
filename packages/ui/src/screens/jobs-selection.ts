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

export function toggleJobSelection(
	selectedJobIds: ReadonlySet<string>,
	jobId: string,
): Set<string> {
	const nextSelectedJobIds = new Set(selectedJobIds);
	if (nextSelectedJobIds.has(jobId)) {
		nextSelectedJobIds.delete(jobId);
	} else {
		nextSelectedJobIds.add(jobId);
	}
	return nextSelectedJobIds;
}

export function toggleAllJobSelection(
	selectedJobIds: ReadonlySet<string>,
	selectableJobIds: readonly string[],
): Set<string> {
	const allSelectableJobsSelected =
		selectableJobIds.length > 0 &&
		selectableJobIds.every((jobId) => selectedJobIds.has(jobId));

	if (allSelectableJobsSelected) {
		const selectableJobIdSet = new Set(selectableJobIds);
		return new Set(
			[...selectedJobIds].filter((jobId) => !selectableJobIdSet.has(jobId)),
		);
	}

	return new Set([...selectedJobIds, ...selectableJobIds]);
}
