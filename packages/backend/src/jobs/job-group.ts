import { executeAttempt } from "./attempt";
import type {
	Job,
	JobAttemptOutcome,
	JobOutput,
	RunWorker,
	PreparedAiJob,
} from "@solid-imager/core/jobs";
import { isRecord } from "@solid-imager/core/utils";
import { logger } from "../logger";

const COMMIT_INTERVAL_MS = 250;
const MAX_COMMIT_ITEMS = 25;

function mediaKey(job: Job) {
	return isRecord(job.payload) && typeof job.payload.mediaId === "string"
		? job.payload.mediaId
		: job.id;
}

export function groupAiClaims(jobs: Job[]) {
	const groups = new Map<string, Job[]>();
	for (const job of jobs) {
		const key = job.claimToken ?? job.id;
		const group = groups.get(key) ?? [];
		group.push(job);
		groups.set(key, group);
	}
	// Overlapping batches must acquire media tickets in the same order.
	return [...groups.values()].map((group) =>
		group.sort((a, b) => mediaKey(a).localeCompare(mediaKey(b))),
	);
}

type Handlers = {
	prepare: (
		job: Job,
		signal: AbortSignal,
		output: JobOutput,
	) => Promise<JobAttemptOutcome>;
	commit: (
		job: Job,
		outcome: JobAttemptOutcome,
		output: JobOutput,
	) => Promise<void>;
	notify: (job: Job, output: JobOutput, notifyParent: boolean) => Promise<void>;
};

// A slot runs one job or a group sharing a lease token. Only successful
// multi-image groups can combine commits. Bound buffered output independently
// from admission so a slow model publishes progress after each image.
export async function executeJobGroup(
	group: Job[],
	repo: RunWorker,
	handlers: Handlers,
	heartbeatMs: number,
) {
	const pending: PreparedAiJob[] = [];
	const live = new Map<
		Job,
		{ controller: AbortController; output: JobOutput; startedAt?: number }
	>(
		group.map((job) => [
			job,
			{ controller: new AbortController(), output: {} },
		]),
	);
	const heartbeat = async () => {
		const results = await Promise.allSettled(
			[...live].map(async ([job, { controller, output }]) => {
				if (controller.signal.aborted) return;
				if (
					await repo.renewLease(job.id, job.attemptCount ?? 0, job.claimToken)
				)
					await output.media?.heartbeat();
				else controller.abort(new Error("Job lease lost or cancelled"));
			}),
		);
		for (const result of results)
			if (result.status === "rejected")
				logger.error({ err: result.reason }, "Job heartbeat failed");
	};
	const cleanup = async (job: Job) => {
		const state = live.get(job);
		live.delete(job);
		await state?.output.media
			?.cleanup()
			.catch((err) =>
				logger.warn({ err, jobId: job.id }, "Job cleanup failed"),
			);
	};
	const finished = async (job: Job) => {
		const startedAt = live.get(job)?.startedAt;
		if (startedAt !== undefined)
			logger.info(
				{
					jobId: job.id,
					attemptCount: job.attemptCount,
					durationMs: Date.now() - startedAt,
				},
				"Job attempt finished",
			);
		await cleanup(job);
	};
	let lastCommit = performance.now();
	const flush = async () => {
		if (!pending.length) return;
		const items = pending.splice(0);
		const committed = items.length > 1 && (await repo.finishAiBatch?.(items));
		for (const [index, item] of items.entries()) {
			if (committed)
				await handlers.notify(
					item.job,
					item.output,
					index === items.length - 1,
				);
			else
				await handlers.commit(
					item.job,
					{ status: "completed", result: item.result },
					item.output,
				);
			await finished(item.job);
		}
		lastCommit = performance.now();
	};
	await executeAttempt({
		heartbeat,
		interval: heartbeatMs,
		execute: async () => {
			for (const job of group) {
				const entry = live.get(job);
				if (!entry) continue;
				if (pending.some((item) => mediaKey(item.job) === mediaKey(job)))
					await flush();
				const { controller, output } = entry;
				entry.startedAt = Date.now();
				logger.info(
					{
						jobId: job.id,
						type: job.type,
						parentId: job.parentId,
						mediaSourceId: job.mediaSourceId,
					},
					"Job started",
				);
				const outcome = await handlers.prepare(job, controller.signal, output);
				if (outcome.status === "completed") {
					pending.push({ job, output, result: outcome.result });
					if (
						group.length === 1 ||
						pending.length >= MAX_COMMIT_ITEMS ||
						performance.now() - lastCommit >= COMMIT_INTERVAL_MS
					)
						await flush();
				} else {
					await flush();
					await handlers.commit(job, outcome, output);
					await finished(job);
				}
			}
			await flush();
		},
		cleanup: async () => {
			for (const job of live.keys()) await cleanup(job);
		},
	});
}
