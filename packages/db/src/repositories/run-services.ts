import type { RunServices } from "@solid-imager/core/jobs";
import type { DrizzleExecutor } from "../types";
import { createBatchRuns } from "./batch-progress";
import { createRunAdmission } from "./run-admission";
import { createRunControl } from "./run-control";
import { createRunCompletion } from "./run-completion";
import { createRunClaims } from "./run-claims";

export function createRunServices(db: () => DrizzleExecutor): RunServices {
	return {
		...createRunAdmission(db),
		...createBatchRuns(db),
		...createRunClaims(db),
		...createRunControl(db),
		...createRunCompletion(db),
	};
}
export { allocateJobId, retryStandaloneRun } from "./run-admission";
export { findLatestCcipJob } from "./run-control";
