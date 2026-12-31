import type { JobStatus } from "@solid-imager/core/jobs";
import { isRecord } from "@solid-imager/core/utils";
import { oracleProperty } from "@tanstack/oracles";
import { eq } from "drizzle-orm";
import * as fc from "fast-check";
import { afterAll, beforeAll, it, expect } from "vitest";
import { jobDrivers } from "../tests/job-drivers";
import { activeRuns as jobs } from "../run-storage";
import { mediaSources } from "../schema";
import { createTestDatabase } from "../tests/test-database";
import { createImportBatch } from "./import-batch";
import { createRunServices } from "./run-services";

const lawId = "import-batch-retry";
const sourceId = "10000000-0000-4000-8000-000000000000";
const tagging = "auto_tagging";
const ccip = "extract_ccip_vector";
const followupStages = [tagging, ccip] as const;
const stageTypes = ["processMedia", ...followupStages] as const;
type Stage = (typeof followupStages)[number];
type TargetKind = "active" | "skipped";
type Action =
	| { kind: "claim"; stage: Stage }
	| {
			kind: "finish";
			target: number;
			stage: Stage;
			attempt: number;
			status: "completed" | "failed";
	  }
	| { kind: "retry" }
	| { kind: "reload" }
	| { kind: "cancel" };

type History = { targets: TargetKind[]; actions: Action[] };

function stageId(target: number, stage: (typeof stageTypes)[number]) {
	const suffix = String(target * 10 + stageTypes.indexOf(stage)).padStart(
		12,
		"0",
	);
	return `20000000-0000-4000-8000-${suffix}`;
}

function finishResult(action: Extract<Action, { kind: "finish" }>) {
	return { attempt: action.attempt };
}

const jobError = "fixture processing error";
type StageState = {
	id: string;
	status: JobStatus;
	attempt: number;
	result: unknown;
	error: string | null;
	started: boolean;
	finished: boolean;
};

function blankStage(id: string, attempt = 0): StageState {
	return {
		id,
		status: "pending",
		attempt,
		result: null,
		error: null,
		started: false,
		finished: false,
	};
}

type Target = {
	cancelRequested?: boolean;
	label: string;
	stages: Map<(typeof stageTypes)[number], StageState>;
};

function initialTargets(kinds: TargetKind[]): Target[] {
	return kinds.map((kind, index) => {
		const stages: Target["stages"] = new Map();
		if (kind === "active") {
			const preparation = blankStage(stageId(index, "processMedia"), 1);
			stages.set("processMedia", {
				...preparation,
				status: "completed",
				started: true,
				finished: true,
			});
			stages.set(tagging, blankStage(stageId(index, tagging)));
			stages.set(ccip, blankStage(stageId(index, ccip)));
		}
		return { label: String(index), stages };
	});
}

function isOpen(stage: StageState) {
	return stage.status === "in_progress" || stage.status === "pending";
}

function sortedStages<T extends { id: string }>(entries: T[]) {
	return entries.sort((left, right) => left.id.localeCompare(right.id));
}

function modelSnapshot(targets: Target[]) {
	const summaries = targets.map(({ label, stages }) => {
		const entries = [...stages.values()];
		const open = entries.some(isOpen);
		return {
			label,
			status: open
				? "in_progress"
				: entries.some((stage) => stage.status === "failed")
					? "failed"
					: entries.some((stage) => stage.status === "cancelled")
						? "cancelled"
						: "completed",
			finished: !open,
		};
	});
	const processed = summaries.filter(
		(target) => target.status === "completed",
	).length;
	const failed = summaries.filter(
		(target) => target.status === "failed",
	).length;
	const cancelled = summaries.filter(
		(target) => target.status === "cancelled",
	).length;
	const finished = processed + failed + cancelled === targets.length;
	return {
		parent: {
			status: finished
				? targets.some((t) => t.cancelRequested)
					? "cancelled"
					: failed > 0
						? "failed"
						: cancelled
							? "cancelled"
							: "completed"
				: "in_progress",
			finished,
			total: targets.length,
			processed,
			failed,
			cancelled,
		},
		targets: summaries,
		stages: sortedStages(
			targets.flatMap(({ stages }) =>
				[...stages.values()].map((stage) => ({ ...stage })),
			),
		),
	};
}

function stepModel(targets: Target[], action: Action) {
	switch (action.kind) {
		case "reload":
			return null;
		case "cancel":
			for (const target of targets)
				for (const stage of target.stages.values()) {
					if (isOpen(stage)) target.cancelRequested = true;
					if (stage.status === "pending") {
						stage.status = "cancelled";
						stage.finished = true;
					}
				}
			return null;
		case "claim": {
			if (
				action.stage === ccip &&
				targets.some(({ stages }) => {
					const preceding = stages.get(tagging);
					return preceding && isOpen(preceding);
				})
			)
				return [];
			const claimed = targets.flatMap(({ stages }) => {
				const stage = stages.get(action.stage);
				if (stage?.status !== "pending") return [];
				stage.status = "in_progress";
				stage.attempt++;
				stage.started = true;
				return [{ id: stage.id, attempt: stage.attempt, status: stage.status }];
			});
			return sortedStages(claimed);
		}
		case "finish": {
			const stage = targets[action.target]?.stages.get(action.stage);
			if (stage?.status !== "in_progress" || stage.attempt !== action.attempt) {
				return null;
			}
			if (targets[action.target].cancelRequested) {
				stage.status = "cancelled";
				stage.finished = true;
				return stage.status;
			}
			stage.status = action.status;
			stage.finished = true;
			if (action.status === "completed") stage.result = finishResult(action);
			else stage.error = jobError;
			return action.status;
		}
		case "retry": {
			const { parent } = modelSnapshot(targets);
			if (!parent.finished || !parent.failed) return null;
			for (const target of targets) target.cancelRequested = false;
			for (const { stages } of targets) {
				for (const [type, stage] of stages) {
					if (stage.status === "failed") {
						stages.set(type, blankStage(stage.id, stage.attempt));
					}
				}
			}
			return "in_progress";
		}
	}
}

type Fixture = Awaited<ReturnType<typeof createTestDatabase>>;
type StoredJob = typeof jobs.$inferSelect;
let fixture: Fixture;

beforeAll(async () => {
	fixture = await createTestDatabase({ retireJobs: true });
	await fixture.database.insert(mediaSources).values({
		id: sourceId,
		name: "Import batch oracle",
		type: "local",
		connectionInfo: { path: "/tmp/solid-imager-import-oracle" },
	});
}, 60_000);

afterAll(async () => {
	await fixture?.client.close();
});

function payloadField(job: StoredJob | undefined, name: string) {
	return isRecord(job?.payload) ? job.payload[name] : undefined;
}

async function startBatch(targets: TargetKind[]) {
	const { database } = fixture;
	await database.delete(jobs);
	return database.transaction(async (tx) => {
		// Start after successful preparation has admitted both enabled stages.
		// Publish the whole fixture in one transaction, as the driver sees an open target.
		const finishedAt = new Date("2020-01-01T00:00:00.000Z");
		const batch = await createImportBatch(
			tx,
			sourceId,
			targets.map((kind, index) => ({
				label: String(index),
				skipped: kind === "skipped",
				work: {
					id: stageId(index, "processMedia"),
					type: "processMedia",
					status: "completed",
					attemptCount: 1,
					startedAt: finishedAt,
					finishedAt,
				},
			})),
		);
		const persistedTargets = await tx
			.select()
			.from(jobs)
			.where(eq(jobs.parentId, batch.id));
		const pending = persistedTargets
			.filter((target) => target.status === "in_progress")
			.flatMap((target) =>
				followupStages.map((type) => ({
					id: stageId(Number(payloadField(target, "label")), type),
					type,
					mediaSourceId: sourceId,
					parentId: target.id,
					payload: { importBatchId: batch.id, importTargetId: target.id },
				})),
			);
		if (pending.length) await tx.insert(jobs).values(pending);
		return batch.id;
	});
}

function observeBatch(rows: StoredJob[], batchId: string) {
	const parent = rows.find(({ id }) => id === batchId);
	const targets = rows
		.filter((row) => row.parentId === batchId)
		.map((row) => ({
			label: String(payloadField(row, "label")),
			status: row.status,
			finished: row.finishedAt !== null,
		}))
		.sort((left, right) => left.label.localeCompare(right.label));
	const stages = rows
		.filter((row) => row.id !== batchId && row.parentId !== batchId)
		.map((row) => ({
			id: row.id,
			status: row.status,
			attempt: row.attemptCount,
			result: row.result,
			error: row.error,
			started: row.startedAt !== null,
			finished: row.finishedAt !== null,
		}));
	return {
		parent: {
			status: parent?.status,
			finished: parent?.finishedAt != null,
			total: payloadField(parent, "total"),
			processed: payloadField(parent, "processed"),
			failed: payloadField(parent, "failed"),
			cancelled: payloadField(parent, "cancelled") ?? 0,
		},
		targets,
		stages,
	};
}

const attemptStage = fc.constantFrom(...followupStages);
const actions: fc.Arbitrary<Action> = fc.oneof(
	fc.record({ kind: fc.constant("claim"), stage: attemptStage }),
	fc.record({
		kind: fc.constant("finish"),
		target: fc.integer({ min: 0, max: 2 }),
		stage: attemptStage,
		attempt: fc.integer({ min: 1, max: 3 }),
		status: fc.constantFrom("completed", "failed"),
	}),
	fc.record({ kind: fc.constant("retry") }),
	fc.record({ kind: fc.constant("reload") }),
	fc.record({ kind: fc.constant("cancel") }),
);

const mixedRetry = "two failed stages reopen one target";
const severalFailedStages = "reopen a target with more than one failed stage";
const obsoleteFinish = "deliver an obsolete finish after a retry claim";
const claimTagging = { kind: "claim", stage: tagging } as const;
const claimCcip = { kind: "claim", stage: ccip } as const;
const retry = { kind: "retry" } as const;

function finish(
	stage: Stage,
	target: number,
	status: "completed" | "failed",
	attempt = 1,
): Action {
	return { kind: "finish", stage, target, attempt, status };
}

const retryAndRedeliver: Action[] = [
	claimTagging,
	finish(tagging, 0, "failed"),
	finish(tagging, 1, "completed"),
	claimCcip,
	finish(ccip, 0, "failed"),
	finish(ccip, 1, "completed"),
	retry,
	retry,
	claimTagging,
	finish(tagging, 0, "completed"),
];
const fixedHistory: History = {
	targets: ["active", "active", "skipped"],
	actions: [
		...retryAndRedeliver,
		finish(tagging, 0, "completed", 2),
		claimCcip,
		finish(ccip, 0, "completed", 2),
		retry,
	],
};

function checkpoint(index: number, action: Action) {
	return `step ${index + 1} ${action.kind}`;
}

oracleProperty({
	id: lawId,
	law: {
		statement:
			"Count each sealed import target once after its last stage settles. Retrying a failed batch reopens only failed stages and removes one failure per reopened target, leaving successful and skipped work intact. A repeat retry or an obsolete attempt cannot change progress.",
		authority:
			"The retryFailedBatch and finishAttempt job repository contracts, and the failed upload retry and settled import work tests.",
		limits:
			"Sealed imports with prepared targets and generated tagging and CCIP outcomes. Upload replacement, scanning, and concurrent PostgreSQL transactions are outside this law.",
	},
	owns: [
		"src/repositories/import-batch.ts#settleImportTarget",
		"src/repositories/batch-progress.ts#retryFailedBatch",
	],
	histories: {
		arbitrary: fc.record({
			targets: fc.array(fc.constantFrom("active", "skipped"), {
				minLength: 2,
				maxLength: 3,
			}),
			actions: fc.array(actions, { minLength: 1, maxLength: 17 }),
		}),
		runs: 24,
		fixedSeeds: [17103],
		states: [severalFailedStages, obsoleteFinish],
		bases: 1,
		drawnBases: 1,
		constructed: [
			{
				name: "retry and redeliver a failed target",
				enters: [severalFailedStages, obsoleteFinish],
				build: ({ actions }) => {
					const retryOutcome =
						actions.find((action) => action.kind === "finish")?.status ??
						"completed";
					return {
						targets: fixedHistory.targets,
						actions: [
							...retryAndRedeliver,
							finish(tagging, 0, retryOutcome, 2),
							claimCcip,
							finish(ccip, 0, "completed", 2),
							retry,
							...actions.slice(0, 3),
						],
					};
				},
			},
		],
		fixed: [
			{
				name: "cancel in-flight work before a late failure",
				history: {
					targets: ["active", "skipped"],
					actions: [
						claimTagging,
						{ kind: "cancel" },
						finish(tagging, 0, "failed"),
						{ kind: "reload" },
						retry,
					],
				},
			},
			{
				name: "cancel pending followups and reload the settled batch",
				history: {
					targets: ["active", "skipped"],
					actions: [
						claimTagging,
						finish(tagging, 0, "completed"),
						{ kind: "cancel" },
						{ kind: "reload" },
						claimCcip,
						retry,
					],
				},
			},
			{
				name: "duplicate completion after reload cannot double count",
				history: {
					targets: ["active", "active"],
					actions: [
						claimTagging,
						finish(tagging, 1, "completed"),
						finish(tagging, 0, "completed"),
						claimCcip,
						finish(ccip, 1, "completed"),
						{ kind: "reload" },
						finish(ccip, 1, "failed"),
						finish(ccip, 0, "failed"),
						retry,
						{ kind: "reload" },
						claimCcip,
						finish(ccip, 0, "completed", 2),
					],
				},
			},
			{ name: mixedRetry, history: fixedHistory },
			{
				name: "keep a successful stage on the target being retried",
				history: {
					targets: ["active", "skipped"],
					actions: [
						claimTagging,
						finish(tagging, 0, "completed"),
						claimCcip,
						finish(ccip, 0, "failed"),
						retry,
						claimTagging,
						claimCcip,
						finish(ccip, 0, "completed", 2),
					],
				},
			},
		],
	},
	model: (history) => {
		const targets = initialTargets(history.targets);
		return [
			{
				checkpoint: "created",
				value: { outcome: null, ...modelSnapshot(targets) },
			},
			...history.actions.map((action, index) => {
				const outcome = stepModel(targets, action);
				return {
					checkpoint: checkpoint(index, action),
					value: { outcome, ...modelSnapshot(targets) },
				};
			}),
		];
	},
	...jobDrivers<History>(lawId, {
		jobs: async (history, observe) => {
			let repository = createRunServices(() => fixture.database);
			const batchId = await startBatch(history.targets);
			const readJobs = () =>
				fixture.database.select().from(jobs).orderBy(jobs.id);
			let rows = await readJobs();
			observe("created", { outcome: null, ...observeBatch(rows, batchId) });
			for (const [index, action] of history.actions.entries()) {
				let outcome: unknown;
				switch (action.kind) {
					case "reload":
						repository = createRunServices(() => fixture.database);
						outcome = null;
						break;
					case "cancel":
						await repository.requestCancellation(batchId);
						outcome = null;
						break;
					case "claim": {
						const claimed = await repository.claimPending(
							history.targets.length,
							{
								includeTypes: [action.stage],
							},
						);
						outcome = Array.isArray(claimed)
							? sortedStages(
									claimed.map(({ id, status, attemptCount: attempt }) => ({
										id,
										status,
										attempt,
									})),
								)
							: claimed;
						break;
					}
					case "finish": {
						const id = stageId(action.target, action.stage);
						const running = rows.find(
							(row) => row.id === id && row.status === "in_progress",
						);
						if (running && running.attemptCount > action.attempt) {
							observe("reach", obsoleteFinish);
						}
						outcome = await repository.finishAttempt(
							id,
							action.attempt,
							action.status === "completed"
								? { status: "completed", result: finishResult(action) }
								: { status: "failed", error: jobError },
							running?.claimToken,
						);
						break;
					}
					case "retry": {
						const failedTargets = rows.filter(
							(row) => row.parentId === batchId && row.status === "failed",
						);
						if (
							rows.some(
								(row) => row.id === batchId && row.status === "failed",
							) &&
							failedTargets.some(
								(target) =>
									rows.filter(
										(row) =>
											row.parentId === target.id && row.status === "failed",
									).length > 1,
							)
						)
							observe("reach", severalFailedStages);
						const reopened = await repository.retryFailedBatch(batchId);
						outcome = reopened === null ? null : reopened?.status;
						break;
					}
				}
				rows = await readJobs();
				observe(checkpoint(index, action), {
					outcome,
					...observeBatch(rows, batchId),
				});
			}
		},
	}),
	calibrations: (["double-count", "restart-success"] as const).map((fault) => ({
		name: "reject " + fault,
		law: lawId,
		history: { fixed: mixedRetry },
		corrupt: (trace: readonly import("@tanstack/oracles").Observation[]) =>
			trace.map((entry) => {
				if (entry.checkpoint !== "step 7 retry") return entry;
				const sample = entry.value as {
					name: string;
					value: ReturnType<typeof modelSnapshot>;
				};
				const { parent, stages } = sample.value;
				const changed =
					fault === "double-count"
						? { parent: { ...parent, failed: -1 } }
						: {
								stages: stages.map((stage) =>
									stage.status === "completed" ? blankStage(stage.id) : stage,
								),
							};
				return {
					...entry,
					value: { ...sample, value: { ...sample.value, ...changed } },
				};
			}),
	})),
});

it("settles the parent once when dispatch fails before item progress", async () => {
	const repo = createRunServices(() => fixture.database);
	await fixture.database.delete(jobs);
	const parent = await repo.create({
		type: "bulk_tagging_parent",
		status: "in_progress",
		payload: { itemized: true, total: 1, processed: 0, failed: 0 },
	});
	const item = await repo.create({
		type: "import_batch_target",
		parentId: parent.id,
		status: "in_progress",
	});
	await repo.create({ type: "auto_tagging", parentId: item.id, payload: {} });
	const [dispatch] = await repo.claimPending(1);
	expect(dispatch.parentId).toBe(item.id);
	expect(
		await repo.finishAttempt(
			dispatch.id,
			1,
			{
				status: "failed",
				error: "invalid payload",
			},
			dispatch.claimToken,
		),
	).toBe("failed");
	const failedParent = await repo.findById(parent.id);
	expect(failedParent).toMatchObject({
		status: "failed",
		finishedAt: expect.any(Date),
		payload: { total: 1, processed: 0, failed: 1 },
	});
	expect(
		await repo.finishAttempt(
			dispatch.id,
			1,
			{
				status: "completed",
				result: null,
			},
			dispatch.claimToken,
		),
	).toBeNull();
	expect(await repo.findById(parent.id)).toEqual(failedParent);
});
