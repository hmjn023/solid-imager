import * as ark from "../../validation";
import type { Job } from "./run-ports";

export const importBatchContextSchema = ark.object({
	importBatchId: ark.uuid(),
	importTargetId: ark.uuid(),
});
export type ImportBatchContext = ark.Output<typeof importBatchContextSchema>;

export const importWorkProgressSchema = ark.object({
	settled: ark.number().int().nonnegative(),
	total: ark.number().int().nonnegative(),
	completionRatio: ark
		.number()
		.min(0)
		.max(1)
		.optional()
		.describe(
			"Target progress, with a fixed share reserved for each possible stage.",
		),
});
export type ImportWorkProgress = ark.Output<typeof importWorkProgressSchema>;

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
	const parsed = importBatchContextSchema.safeParse(payload);
	return parsed.success && parsed.data.importTargetId === job.parentId
		? parsed.data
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
	["auto_tagging", "region_tagging"],
	importAiStages[1],
	importAiStages[2],
] as const;
