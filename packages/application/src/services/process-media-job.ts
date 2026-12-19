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
