import "../../ark.config";
import { type } from "arktype";
import type { Job, RunAdmission } from "./run-ports";

export const importBatchContextSchema = type({
	importBatchId: "string.uuid",
	importTargetId: "string.uuid",
});
export type ImportBatchContext = typeof importBatchContextSchema.infer;

export const importWorkProgressSchema = type({
	settled: "0 <= number.integer <= 9007199254740991",
	total: "0 <= number.integer <= 9007199254740991",
	"completionRatio?": type("0 <= number <= 1").describe(
		"Target progress, with a fixed share reserved for each possible stage.",
	),
});
export type ImportWorkProgress = typeof importWorkProgressSchema.infer;

export function readImportBatch(job: Pick<Job, "payload" | "parentId">) {
	if (!job.parentId) return undefined;
	let payload = job.payload;
	if (typeof payload === "string") {
		try {
			payload = JSON.parse(payload);
		} catch {
			return undefined;
		}
	}
	const parsed = importBatchContextSchema(payload);
	return !(parsed instanceof type.errors) &&
		parsed.importTargetId === job.parentId
		? parsed
		: undefined;
}

// Order is shared by admission, the database dependency guard, the worker
// and progress reporting. Only the first type creates new import work.
export const inferenceStages = [
	{
		types: ["auto_tagging"],
		extra: ["region_tagging", "region_detection"],
		task: "tagging",
		region: null,
		enabled: "enableAutoTagging",
		parent: "bulk_tagging_parent",
	},
	{
		types: ["extract_embedding_vector"],
		extra: [],
		task: null,
		region: "gemma2",
		enabled: "enableAutoEmbeddingExtraction",
		parent: "batch_embedding_parent",
	},
	{
		types: ["extract_ccip_vector"],
		extra: [],
		task: "ccip",
		region: "ccip",
		enabled: "enableAutoCcipExtraction",
		parent: "batch_ccip_parent",
	},
] as const;
export const importAiStages = inferenceStages.map((stage) => stage.types);
export const workerAiStages = inferenceStages.map((stage) => [
	...stage.types,
	...stage.extra,
]);

export type InferenceSettings = Partial<
	Record<(typeof inferenceStages)[number]["enabled"], boolean>
>;

export function automaticStages(
	settings: InferenceSettings,
	mediaType: string,
	skipMetadata: boolean,
) {
	if (mediaType !== "image" && mediaType !== "video") return [];
	return inferenceStages.filter(
		(stage) =>
			settings[stage.enabled] && !(skipMetadata && stage.task === "tagging"),
	);
}

export async function enqueueInference(
	queue: Pick<RunAdmission, "create" | "createIfUnique">,
	settings: InferenceSettings,
	input: { mediaType: string; mediaId: string; sourceId: string },
	skipMetadata: boolean,
	owner?: ImportWorkOwner,
) {
	for (const stage of automaticStages(
		settings,
		input.mediaType,
		skipMetadata,
	)) {
		const work = {
			type: stage.types[0],
			mediaSourceId: input.sourceId,
			payload: { mediaId: input.mediaId },
		};
		if (owner) await queue.createIfUnique(work, owner);
		else if (stage.task === "tagging") await queue.create(work);
		else await queue.createIfUnique(work);
	}
}

export type ImportWorkOwner = ImportBatchContext & {
	workId: string;
	claimToken?: string | null;
	attempt: number;
};

export function importWorkOwner(job: Job): ImportWorkOwner | undefined {
	const context = readImportBatch(job);
	return context
		? {
				...context,
				workId: job.id,
				claimToken: job.claimToken,
				attempt: job.attemptCount ?? 0,
			}
		: undefined;
}
