import type { Job, JobOutput, VectorJobAttempt } from "@solid-imager/core/jobs";
import { isRecord } from "@solid-imager/core/utils";
import { captureVectorStamps } from "@solid-imager/db";
import { db } from "~/infrastructure/db";

// Single jobs already carry a model/version/stamp revision. For chunks, import
// children and pre-upgrade jobs, snapshot every input before calling the model.
export async function prepareVectorAttempt(
	job: Job,
	mediaSourceId: string,
	ids: string[],
	output?: JobOutput,
): Promise<VectorJobAttempt> {
	const owner: VectorJobAttempt = {
		id: job.id,
		attemptCount: job.attemptCount ?? 0,
		claimToken: job.claimToken,
		mediaSourceId,
		...(output && { output }),
	};
	if (
		job.claimToken &&
		!(isRecord(job.payload) && job.payload.vectorRevision !== undefined)
	) {
		owner.mediaStamps = await captureVectorStamps(db, mediaSourceId, ids);
	}
	return owner;
}
