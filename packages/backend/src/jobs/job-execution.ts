import "@solid-imager/core/ark-config";
import { executeJobGroup } from "./job-group";

import { JobOutputError } from "@solid-imager/db";
import { HEARTBEAT_MS } from "./attempt";
import { shouldRetryJob } from "./job-retry";
import { notifyBatchState } from "../events/batch-state";
import { readImportBatch } from "@solid-imager/core/jobs";

import type {
	RunWorker,
	Job,
	JobAttemptOutcome,
	JobOutput,
} from "@solid-imager/core/jobs";
import { RealtimeEventBus } from "../events/realtime-event-bus";
import { logger } from "../logger";

import { removeJobTransferFile } from "../services/job-transfer-storage";

type JsonSafeValue =
	| string
	| number
	| boolean
	| null
	| JsonSafeValue[]
	| { [key: string]: JsonSafeValue };

function toJsonSafeValue(value: unknown): JsonSafeValue {
	if (
		value === null ||
		value === undefined ||
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean"
	) {
		return value ?? null;
	}
	if (value instanceof Date) {
		return value.toISOString();
	}
	if (Array.isArray(value)) {
		return value.map(toJsonSafeValue);
	}
	if (typeof value === "object") {
		const result: Record<string, JsonSafeValue> = {};
		for (const [key, val] of Object.entries(value)) {
			result[key] = toJsonSafeValue(val);
		}
		return result;
	}
	return null;
}

const PublicJobFailureMessage = "Job failed";
export type JobProcessor = (
	job: Job,
	signal: AbortSignal,
	output: JobOutput,
) => Promise<unknown>;
export class JobExecution {
	constructor(
		private readonly jobRepo: RunWorker,
		private readonly processor: JobProcessor,
		private readonly inline?: {
			settled: (
				status: Awaited<ReturnType<RunWorker["finishAttempt"]>>,
			) => void;
		},
	) {}
	async run(group: Job[]) {
		await executeJobGroup(
			group,
			this.jobRepo,
			{
				prepare: (job, signal, output) =>
					this.prepareAttempt(job, signal, output),
				commit: (job, outcome, output) =>
					this.commitAttempt(job, outcome, output),
				notify: (job, output, notifyParent) =>
					this.notifyAttempt(job, "completed", output, notifyParent),
			},
			HEARTBEAT_MS,
		);
	}
	private async cancellationBeforeStart(id: string) {
		for (let attempt = 0; ; attempt++) {
			try {
				return await this.jobRepo.isCancellationRequested(id);
			} catch (error) {
				if (attempt >= 2) throw error;
				await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
			}
		}
	}
	private async prepareAttempt(
		job: Job,
		signal: AbortSignal,
		output: JobOutput,
	) {
		const attemptCount = job.attemptCount ?? 0;
		let outcome: JobAttemptOutcome;
		let started = false;
		try {
			if (await this.cancellationBeforeStart(job.id))
				outcome = { status: "cancelled" };
			else {
				if (
					job.type === "import_upload" &&
					!(await this.jobRepo.renewLease(job.id, attemptCount, job.claimToken))
				)
					throw new Error("Import reservation no longer active");
				started = true;
				const result = await this.processor(job, signal, output);
				outcome = {
					status: "completed",
					result:
						result !== undefined ? toJsonSafeValue(result) : { success: true },
				};
			}
		} catch (error) {
			const retryable = started ? shouldRetryJob(job, error) : !this.inline;
			logger.warn(
				{ err: error, jobId: job.id, attemptCount, retryable },
				"Job processor failed",
			);
			outcome = {
				status: "failed",
				error: error instanceof Error ? error.message : String(error),
				...(retryable && { retryable: true }),
				...(!started && retryable && { beforeStart: true }),
			};
		}
		return outcome;
	}
	private async commitAttempt(
		job: Job,
		outcome: JobAttemptOutcome,
		output: JobOutput,
	) {
		try {
			await this.finishAttempt(
				job,
				outcome,
				Object.keys(output).length ? output : undefined,
			);
		} catch (error) {
			// Only a known rolled-back output error may be submitted as a failure.
			if (!(error instanceof JobOutputError)) throw error;
			const cause = error.cause;
			logger.warn({ err: cause, jobId: job.id }, "Job output rolled back");
			await this.finishAttempt(
				job,
				{
					status: "failed",
					error: cause instanceof Error ? cause.message : String(cause),
					retryable: shouldRetryJob(job, cause),
				},
				output.media || output.afterSettlement
					? { media: output.media, afterSettlement: output.afterSettlement }
					: undefined,
			);
		}
	}
	private async finishAttempt(
		job: Job,
		outcome: JobAttemptOutcome,
		output?: JobOutput,
	): Promise<void> {
		const status = await this.jobRepo.finishAttempt(
			job.id,
			job.attemptCount ?? 0,
			outcome,
			job.claimToken,
			output,
		);
		this.inline?.settled(status);
		if (!status) await this.observe(job, () => output?.afterSettlement?.(null));
		if (!status) {
			logger.warn(
				{ jobId: job.id, attemptCount: job.attemptCount ?? 0 },
				"Discarded outcome for stale job attempt",
			);
			return;
		}
		await this.notifyAttempt(job, status, output, true);
	}
	private async observe(job: Job, action: () => void | Promise<void>) {
		try {
			await action();
		} catch (error) {
			logger.error(
				{ err: error, jobId: job.id },
				"Job observer failed after settlement",
			);
		}
	}
	private async notifyAttempt(
		job: Job,
		status: NonNullable<Awaited<ReturnType<RunWorker["finishAttempt"]>>>,
		output: JobOutput | undefined,
		notifyParent: boolean,
	) {
		// Run observers independently. Cleanup or a subscriber failure must not suppress parent progress.
		await this.observe(job, () => output?.afterSettlement?.(status));
		const batch = readImportBatch(job);
		const context = {
			jobId: job.id,
			...(batch && { importBatchId: batch.importBatchId }),
		};
		if (status === "pending" && !output?.awaitingFile) {
			await this.observe(job, () => {
				RealtimeEventBus.publishJob("job-retried", {
					jobId: job.id,
					message: "Automatic retry scheduled",
				});
			});
			return;
		}
		if (status === "completed")
			await this.observe(job, () => output?.afterCommit?.());
		const artifact = job.artifactPath;
		if (status === "cancelled" && artifact)
			await this.observe(job, () => removeJobTransferFile(artifact));
		await this.observe(job, () => {
			switch (status) {
				case "completed":
					RealtimeEventBus.publishJob("job-completed", {
						...context,
						message: "Job completed",
					});
					break;
				case "failed":
					RealtimeEventBus.publishJob("job-failed", {
						...context,
						error: PublicJobFailureMessage,
					});
					break;
				case "cancelled":
					RealtimeEventBus.publishJob("job-cancelled", {
						...context,
						message: "Job cancelled",
					});
					break;
			}
		});
		if (notifyParent && batch)
			await this.observe(job, () =>
				notifyBatchState(this.jobRepo, batch.importBatchId),
			);
	}
}
