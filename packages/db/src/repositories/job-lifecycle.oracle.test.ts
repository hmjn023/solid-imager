import type { Job, JobAttemptOutcome } from "@solid-imager/core/jobs";
import { oracleProperty } from "@tanstack/oracles";
import { eq } from "drizzle-orm";
import fc from "fast-check";
import { afterAll, beforeAll } from "vitest";
import { jobDrivers } from "../tests/job-drivers";
import { jobs } from "../schema";
import { createTestDatabase } from "../tests/test-database";
import { createJobRepository } from "./job-repository";

const expiredAt = new Date("2000-01-01T00:00:00.000Z");
const recoveryCutoff = new Date("2001-01-01T00:00:00.000Z");
const lawId = "standalone-job-lifecycle";

type Action =
	| { kind: "create" }
	| { kind: "refresh" }
	| { kind: "claim"; limit: number }
	| { kind: "cancel"; index: number }
	| { kind: "expire"; index: number }
	| { kind: "requeue" }
	| {
			kind: "finish";
			index: number;
			attempt: "current" | "previous";
			outcome: JobAttemptOutcome;
	  };

function jobId(index: number) {
	// Make UUID order the reverse of queue order so a claim must honor creation time.
	return `11111111-1111-4111-8111-${String(99 - index).padStart(12, "0")}`;
}

function sortById<T extends { id: string }>(rows: T[]) {
	return rows.sort((left, right) => left.id.localeCompare(right.id));
}

function finishAttemptNumber(
	action: Extract<Action, { kind: "finish" }>,
	latest = 0,
) {
	return action.attempt === "current" ? latest : Math.max(0, latest - 1);
}

const create = { kind: "create" } as const;
const refresh = { kind: "refresh" } as const;
const claim = { kind: "claim", limit: 1 } as const;
const expireFirst = { kind: "expire", index: 0 } as const;
const requeue = { kind: "requeue" } as const;
const cancelFirst = { kind: "cancel", index: 0 } as const;
const completeFirst = {
	kind: "finish",
	index: 0,
	attempt: "current",
	outcome: { status: "completed", result: false },
} as const;
const finishOld = { ...completeFirst, attempt: "previous" } as const;

const jobIndex = fc.integer({ min: 0, max: 2 });
const outcomes: fc.Arbitrary<JobAttemptOutcome> = fc.oneof(
	fc.record({
		status: fc.constant("completed"),
		result: fc.oneof(
			fc.boolean(),
			fc.constant(null),
			fc.record({ processed: fc.nat() }),
		),
	}),
	fc.record({ status: fc.constant("failed"), error: fc.string() }),
	fc.record({ status: fc.constant("cancelled") }),
);
const actions: fc.Arbitrary<Action> = fc.oneof(
	fc.record({ kind: fc.constant("create") }),
	fc.constant(refresh),
	fc.record({
		kind: fc.constant("claim"),
		limit: fc.integer({ min: 0, max: 3 }),
	}),
	fc.record({ kind: fc.constant("cancel"), index: jobIndex }),
	fc.record({ kind: fc.constant("expire"), index: jobIndex }),
	fc.record({ kind: fc.constant("requeue") }),
	fc.record({
		kind: fc.constant("finish"),
		index: jobIndex,
		attempt: fc.constantFrom("current", "previous"),
		outcome: outcomes,
	}),
);

type JobState = {
	status: Job["status"];
	attempt: number | undefined;
	started: boolean;
	finished: boolean;
	cancelRequested: boolean;
	cancelled: boolean;
	result: unknown;
	error: string | null;
};
const pending: JobState = {
	status: "pending",
	attempt: 0,
	started: false,
	finished: false,
	cancelRequested: false,
	cancelled: false,
	result: null,
	error: null,
};

type ExpectedJob = JobState & { expired: boolean; refresh: boolean };

function cancel(job: ExpectedJob) {
	job.status = "cancelled";
	job.cancelRequested = true;
	job.cancelled = true;
	job.finished = true;
}

function stepModel(queue: Map<string, ExpectedJob>, action: Action) {
	switch (action.kind) {
		case "refresh":
			if (
				[...queue.values()].some(
					(job) =>
						job.refresh && ["pending", "in_progress"].includes(job.status),
				)
			)
				return false;
			queue.set(jobId(queue.size), {
				...pending,
				expired: false,
				refresh: true,
			});
			return true;
		case "create":
			queue.set(jobId(queue.size), {
				...pending,
				expired: false,
				refresh: false,
			});
			return null;
		case "claim": {
			const claimed = [...queue]
				.filter(([, job]) => job.status === "pending")
				.slice(0, action.limit);
			const attempts = claimed.map(([id, job]) => {
				const attempt = (job.attempt ?? 0) + 1;
				queue.set(id, {
					...pending,
					refresh: job.refresh,
					status: "in_progress",
					attempt,
					started: true,
					expired: false,
				});
				return { id, attempt, status: "in_progress" };
			});
			return sortById(attempts);
		}
		case "cancel": {
			const job = queue.get(jobId(action.index));
			if (job?.status === "pending") cancel(job);
			if (job?.status === "in_progress") {
				job.cancelRequested = true;
				job.expired = false;
			}
			return null;
		}
		case "expire": {
			const job = queue.get(jobId(action.index));
			if (job) job.expired = true;
			return null;
		}
		case "requeue": {
			const expired = [...queue].filter(
				([, job]) => job.status === "in_progress" && job.expired,
			);
			for (const [id, job] of expired) {
				if (job.cancelRequested) cancel(job);
				else
					queue.set(id, {
						...pending,
						refresh: job.refresh,
						attempt: job.attempt,
						expired: false,
					});
			}
			return expired.length;
		}
		case "finish": {
			const job = queue.get(jobId(action.index));
			if (
				job?.status !== "in_progress" ||
				finishAttemptNumber(action, job.attempt) !== job.attempt
			)
				return null;
			if (job.cancelRequested || action.outcome.status === "cancelled") {
				cancel(job);
			} else {
				job.status = action.outcome.status;
				job.finished = true;
				if (action.outcome.status === "completed")
					job.result = action.outcome.result;
				else job.error = action.outcome.error;
			}
			return job.status;
		}
	}
}

function observeJob(job: Job): JobState {
	return {
		status: job.status,
		attempt: job.attemptCount,
		started: job.startedAt != null,
		finished: job.finishedAt != null,
		cancelRequested: job.cancelRequestedAt != null,
		cancelled: job.cancelledAt != null,
		result: job.result,
		error: job.error,
	};
}

function checkpoint(index: number, action: Action) {
	return `step ${index + 1} ${action.kind}`;
}

let fixture: Awaited<ReturnType<typeof createTestDatabase>>;

beforeAll(async () => {
	fixture = await createTestDatabase();
}, 60_000);

afterAll(async () => {
	await fixture?.client.close();
});

const repository = createJobRepository(() => fixture.database);
const staleAttempt = "old attempt after a reclaim";
const requestedCancellation = "cancel request before finishing";
const reclaimedHistory = "recovery gives the job to a new attempt";

oracleProperty({
	id: lawId,
	law: {
		statement:
			"Only a running job's current attempt can finish it. Cancellation wins when requested before finishing; recovery makes expired work claimable again or finalizes its pending cancellation. Claims take the oldest pending jobs up to the requested limit.",
		authority:
			"The IJobRepository finishAttempt contract, the JobRepository recovery policy, and the server's job-state-persistence regressions.",
		limits:
			"Standalone processMedia and singleton tag dictionary refresh jobs on one database connection. Batch jobs, notification, and multi-connection locking are outside this law.",
	},
	owns: [
		"src/repositories/job-repository.ts#create",
		"src/repositories/job-repository.ts#createIfUnique",
		"src/repositories/job-repository.ts#claimPending",
		"src/repositories/job-repository.ts#buildSimpleClaimQuery",
		"src/repositories/job-repository.ts#requestCancellation",
		"src/repositories/job-repository.ts#finishAttempt",
		"src/repositories/job-repository.ts#requeueStaleInProgress",
	],
	histories: {
		arbitrary: fc.array(actions, { minLength: 1, maxLength: 14 }),
		runs: 36,
		fixedSeeds: [14113],
		states: [staleAttempt, requestedCancellation],
		bases: 1,
		drawnBases: 1,
		constructed: [
			{
				name: "deliver a stale completion after the new claim",
				enters: [staleAttempt],
				build: (tail) => [
					create,
					claim,
					expireFirst,
					requeue,
					claim,
					finishOld,
					...tail.slice(0, 8),
				],
			},
			{
				name: "complete an attempt with a pending cancel request",
				enters: [requestedCancellation],
				build: (tail) => [
					create,
					claim,
					cancelFirst,
					completeFirst,
					...tail.slice(0, 10),
				],
			},
		],
		fixed: [
			{
				name: "deduplicate while active and admit again after settlement",
				history: [
					refresh,
					refresh,
					claim,
					refresh,
					expireFirst,
					requeue,
					claim,
					{ ...finishOld, outcome: { status: "failed", error: "late" } },
					refresh,
					completeFirst,
					refresh,
				],
			},
			{
				name: "expired cancellation is terminal",
				history: [
					refresh,
					claim,
					cancelFirst,
					expireFirst,
					requeue,
					claim,
					completeFirst,
					refresh,
				],
			},
			{
				name: reclaimedHistory,
				history: [
					create,
					claim,
					expireFirst,
					requeue,
					claim,
					finishOld,
					completeFirst,
				],
			},
			{
				name: "cancelled and fresh jobs cannot be requeued",
				history: [
					create,
					create,
					create,
					cancelFirst,
					{ kind: "claim", limit: 3 },
					{ kind: "cancel", index: 1 },
					{ kind: "expire", index: 1 },
					requeue,
					claim,
				],
			},
			{
				name: "terminal completion survives late cancellation",
				history: [
					create,
					claim,
					completeFirst,
					cancelFirst,
					expireFirst,
					requeue,
					claim,
				],
			},
			{
				name: "older jobs are claimed first regardless of UUID order",
				history: [
					create,
					create,
					create,
					{ kind: "claim", limit: 0 },
					{ kind: "claim", limit: 2 },
					claim,
				],
			},
			{
				name: "failed work retains its error and is not reclaimed",
				history: [
					create,
					claim,
					{
						...completeFirst,
						outcome: { status: "failed", error: "storage unavailable" },
					},
					expireFirst,
					requeue,
					claim,
				],
			},
		],
	},
	model: (history) => {
		const queue = new Map<string, ExpectedJob>();
		return history.map((action, index) => {
			const outcome = stepModel(queue, action);
			const rows = sortById(
				[...queue].map(([id, { expired, ...job }]) => ({ id, ...job })),
			);
			return {
				checkpoint: checkpoint(index, action),
				value: { outcome, rows },
			};
		});
	},
	...jobDrivers<Action[]>(lawId, {
		jobs: async (history, observe) => {
			const { database } = fixture;
			await database.delete(jobs);
			let stored = new Map<string, Job>();
			for (const [index, action] of history.entries()) {
				let outcome: unknown = null;
				switch (action.kind) {
					case "refresh":
						outcome =
							(await repository.createIfUnique({
								id: jobId(stored.size),
								type: "tag_dictionary_refresh",
								createdAt: new Date(Date.UTC(2020, 0, 1, 0, 0, stored.size)),
							})) !== null;
						break;
					case "create":
						await repository.create({
							id: jobId(stored.size),
							type: "processMedia",
							createdAt: new Date(Date.UTC(2020, 0, 1, 0, 0, stored.size)),
						});
						break;
					case "claim": {
						const claimed = await repository.claimPending(action.limit);
						outcome = Array.isArray(claimed)
							? sortById(
									claimed.map(({ id, attemptCount: attempt, status }) => ({
										id,
										attempt,
										status,
									})),
								)
							: claimed;
						break;
					}
					case "cancel":
						await repository.requestCancellation(jobId(action.index));
						break;
					case "expire":
						// Set the timestamp directly so a history can age one job without waiting.
						await database
							.update(jobs)
							.set({ updatedAt: expiredAt })
							.where(eq(jobs.id, jobId(action.index)));
						break;
					case "requeue":
						outcome = await repository.requeueStaleInProgress(recoveryCutoff);
						break;
					case "finish": {
						const id = jobId(action.index);
						const job = stored.get(id);
						if (job?.status === "in_progress") {
							if (action.attempt === "previous" && (job.attemptCount ?? 0) > 1)
								observe("reach", staleAttempt);
							if (action.attempt === "current" && job.cancelRequestedAt)
								observe("reach", requestedCancellation);
						}
						outcome = await repository.finishAttempt(
							id,
							finishAttemptNumber(action, job?.attemptCount),
							action.outcome,
						);
						break;
					}
				}
				const rows = await database.select().from(jobs).orderBy(jobs.id);
				stored = new Map(rows.map((job) => [job.id, job]));
				observe(checkpoint(index, action), {
					outcome,
					rows: rows.map((job) => ({
						id: job.id,
						refresh: job.type === "tag_dictionary_refresh",
						...observeJob(job),
					})),
				});
			}
		},
	}),
	calibrations: (["duplicate", "missing", "stale"] as const).map((fault) => ({
		name: "reject " + fault + " work",
		law: lawId,
		history: { fixed: reclaimedHistory },
		corrupt: (trace: readonly import("@tanstack/oracles").Observation[]) =>
			trace.map((entry) => {
				if (entry.checkpoint !== "step 6 finish") return entry;
				const sample = entry.value as {
					name: string;
					value: { rows: JobState[] };
				};
				const [row] = sample.value.rows;
				const rows =
					fault === "duplicate"
						? [row, row]
						: fault === "missing"
							? []
							: [{ ...row, status: "completed", result: "stale output" }];
				return {
					...entry,
					value: { ...sample, value: { ...sample.value, rows } },
				};
			}),
	})),
});

oracleProperty({
	id: "overlapping-admissions",
	law: {
		statement:
			"Replaying overlapping sets of stable request IDs admits every input exactly once without dropping new work.",
		authority: "enqueueMany ignoreConflicts and jobs primary key",
		limits: "Client-assigned IDs, one connection, no mutable payload merge.",
	},
	owns: ["src/repositories/job-repository.ts#enqueueMany"],
	histories: {
		arbitrary: fc.array(
			fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 1, maxLength: 8 }),
			{ minLength: 1, maxLength: 6 },
		),
		runs: 12,
		fixedSeeds: [952],
		fixed: [
			{
				name: "repeat old work with a fresh tail",
				history: [
					[1, 2],
					[2, 3, 3],
					[1, 2, 3],
				],
			},
		],
	},
	model: (history) => {
		const seen = new Set<number>();
		return history.map((batch, index) => {
			const previous = seen.size;
			for (const id of batch) seen.add(id);
			return {
				checkpoint: "admit " + index,
				value: {
					inserted: seen.size - previous,
					inputs: sortById(
						[...seen].map((input) => ({ id: jobId(input), input })),
					),
				},
			};
		});
	},
	...jobDrivers<number[][]>("overlapping-admissions", {
		jobs: async (history, observe) => {
			await fixture.database.delete(jobs);
			for (const [index, batch] of history.entries()) {
				const inserted = await repository.enqueueMany(
					batch.map((input) => ({
						id: jobId(input),
						type: "processMedia",
						payload: { input },
					})),
					{ ignoreConflicts: true },
				);
				const rows = await fixture.database.select().from(jobs);
				const inputs = sortById(
					rows.map(({ id, payload }) => ({
						id,
						input:
							payload && typeof payload === "object" && "input" in payload
								? payload.input
								: null,
					})),
				);
				observe("admit " + index, { inserted, inputs });
			}
		},
	}),
	calibrations: [
		{
			name: "detect missing input",
			law: "overlapping-admissions",
			history: { fixed: "repeat old work with a fresh tail" },
			corrupt: (trace) =>
				trace.map((entry, index) => {
					if (index !== trace.length - 1) return entry;
					const sample = entry.value as {
						name: string;
						value: {
							inserted: number;
							inputs: { id: string; input: number }[];
						};
					};
					const inputs = sample.value.inputs.filter(({ input }) => input !== 3);
					return {
						...entry,
						value: { ...sample, value: { ...sample.value, inputs } },
					};
				}),
		},
	],
});
