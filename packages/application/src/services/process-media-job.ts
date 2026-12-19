import type { ImportWorkOwner, RunAdmission } from "@solid-imager/core/jobs";
import type { Transaction } from "@solid-imager/core/ports";
/** Start the normal import pipeline for a newly registered local file. */
export function createProcessMediaJob(
	mediaSourceId: string,
	mediaId: string,
	sourcePath: string,
) {
	return {
		type: "processMedia",
		mediaSourceId,
		payload: { mediaId, sourcePath, type: "processMedia" },
	};
}

/** Persist the next step before the registration commits. Batch children keep their owner. */
export async function admitRegisteredMedia(
	queue: RunAdmission,
	tx: Transaction,
	sourceId: string,
	mediaId: string,
	sourcePath: string,
	owner?: ImportWorkOwner,
): Promise<void> {
	if (!owner && queue.requestMediaProcessing) {
		await queue.requestMediaProcessing(sourceId, mediaId, undefined, tx);
		return;
	}
	const job = createProcessMediaJob(sourceId, mediaId, sourcePath);
	if (owner) await queue.createIfUnique(job, owner, tx);
	else await queue.create(job, tx);
}
