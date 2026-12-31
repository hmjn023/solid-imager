import type { Job, JobOutput, VectorJobAttempt } from "@solid-imager/core/jobs";
import { isRecord } from "@solid-imager/core/utils";
import { captureVectorStamps } from "@solid-imager/db";
import { db } from "../db";

// Capture the input stamp for work admitted without an explicit vector revision.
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
