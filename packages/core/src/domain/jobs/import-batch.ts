import "../../ark.config";
import { type } from "arktype";
import type { Job } from "./run-ports";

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

export const importAiStages = [
	["auto_tagging"],
	["extract_embedding_vector", "extract_embedding_batch"],
	["extract_ccip_vector"],
] as const;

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

// Region tagging shares inference capacity but is never an import dependency.
export const workerAiStages = [
	["auto_tagging", "region_tagging", "region_detection"],
	importAiStages[1],
	importAiStages[2],
] as const;
