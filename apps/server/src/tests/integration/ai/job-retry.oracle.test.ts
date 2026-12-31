vi.mock("@solid-imager/backend/jobs/media-tickets", () => ({
	processMediaTicket: async (
		job: { mediaSourceId: string },
		_output: unknown,
		plan: { targets: { mediaId: string }[]; force: boolean },
	) => {
		await extract(job.mediaSourceId, plan.targets[0].mediaId, plan.force);
	},
}));
import { retireTestJobs } from "@solid-imager/db/testing";
import { mkdir, writeFile, utimes, rm } from "node:fs/promises";
import path from "node:path";
import { getInputPath } from "@solid-imager/backend/services/job-transfer-storage";
import { call } from "@orpc/server";
import { jobsRouter } from "@solid-imager/backend/api/routers/jobs-router";
import {
	createRepositories,
	retryStandaloneRun,
	activeRuns as jobs,
} from "@solid-imager/db";
import { mediaSources } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import * as fc from "fast-check";
import { beforeAll, it, expect, vi } from "vitest";
import { db } from "@solid-imager/backend/db";
import { services } from "@solid-imager/backend/service-registry";
import { JobWorker } from "@solid-imager/backend/jobs/job-worker";
import { processJob } from "@solid-imager/backend/services/job-dispatch-service";
import { RealtimeEventBus } from "@solid-imager/backend/events/realtime-event-bus";

const extract = vi.hoisted(() => vi.fn());
vi.mock("@solid-imager/backend/services/ccip-vector-service", () => ({
	ccipVectorService: { extract },
}));
const SOURCE = "11111111-1111-4111-8111-111111111111";
const MEDIA_IDS = [
	"21111111-1111-4111-8111-111111111111",
	"31111111-1111-4111-8111-111111111111",
];
const repo = createRepositories(() => db, console).job;
const worker = new JobWorker(repo, processJob);
beforeAll(async () => {
	await retireTestJobs(db);
	services.registerJobRepository(repo);
	await db.insert(mediaSources).values({
		id: SOURCE,
		name: "local",
		type: "local",
		connectionInfo: { path: "/unused" },
	});
});
const timeout = () =>
	Object.assign(new Error("fixture timeout"), { code: "TIMEOUT" });
const LAW = "automatic-retry-eligibility-and-accounting";
const ACTIONS = fc.constantFrom(
	"timeout",
	"partial",
	"missing",
	"success",
	"early",
	"due",
	"cancel",
	"replay",
);
oracleProperty({
	id: LAW,
	law: {
		statement:
			"Delay transient failures up to three times. Only due jobs are visible to polling. Settle an item once, on success, cancellation or terminal failure.",
		authority: "Worker retry and batch progress (#619)",
		limits:
			"PGlite, simulated inference and database deadlines. No actual waiting.",
	},
	owns: [
		"packages/backend/src/jobs/job-worker.ts#JobWorker.processJob",
		"packages/backend/src/jobs/media-tickets.ts#processMediaTicket",
	],
	histories: {
		arbitrary: fc.array(ACTIONS, { minLength: 1, maxLength: 14 }),
		runs: 20,
		fixedSeeds: [619],
		fixed: [
			{
				name: "exhaust",
				history: [
					"timeout",
					"early",
					"due",
					"partial",
					"due",
					"timeout",
					"due",
					"partial",
					"due",
				],
			},
			{
				name: "recover",
				history: ["partial", "replay", "early", "due", "success", "replay"],
			},
			{ name: "stop", history: ["timeout", "cancel", "due"] },
			{ name: "permanent", history: ["timeout", "due", "missing"] },
		],
	},
	model: (history) => {
		let status = "in_progress",
			attempt = 1,
			retries = 0,
			failed = 0,
			processed = 0;
		return history.map((action) => {
			if (action === "cancel" && status === "pending") status = "cancelled";
			else if (action === "due" && status === "pending") {
				attempt++;
				status = "in_progress";
			} else if (
				status === "in_progress" &&
				["timeout", "partial", "missing", "success"].includes(action)
			) {
				if (action === "success") {
					status = "completed";
					processed = 1;
				} else if (action !== "missing" && retries < 3) {
					status = "pending";
					retries++;
				} else {
					status = "failed";
					failed = 1;
				}
			}
			const parent =
				status === "cancelled"
					? "cancelled"
					: status === "pending"
						? "in_progress"
						: status;
			return {
				status,
				attempt,
				retries,
				delayed: status === "pending",
				parent,
				failed,
				processed,
				eligible: false,
				withinWindow: true,
			};
		});
	},
	driver: async (history, observe) => {
		await db.delete(jobs);
		const parent = await repo.create({
			type: "batch_ccip_parent",
			status: "in_progress",
			payload: { itemized: true, total: 1, processed: 0, failed: 0 },
		});
		const target = await repo.create({
			type: "import_batch_target",
			parentId: parent.id,
			status: "in_progress",
		});
		const child = await repo.create({
			parentId: target.id,
			mediaSourceId: SOURCE,
			type: "extract_ccip_vector",
			payload: {
				mediaId: MEDIA_IDS[0],
				importBatchId: parent.id,
				importTargetId: target.id,
			},
		});
		let [current] = await repo.claimPending(1);
		let previous = current;
		for (const [i, action] of history.entries()) {
			const before = await repo.findById(child.id);
			let withinWindow = true;
			if (action === "cancel" && before?.status === "pending")
				await repo.requestCancellation(child.id);
			else if (action === "due" && before?.status === "pending") {
				await db
					.update(jobs)
					.set({ availableAt: sql`clock_timestamp()-interval '1 second'` })
					.where(eq(jobs.id, child.id));
				[current] = await repo.claimPending(1);
			} else if (action === "replay") {
				await repo.finishAttempt(
					child.id,
					previous.attemptCount ?? 0,
					{ status: "failed", error: "late", retryable: true },
					previous.claimToken === current.claimToken
						? crypto.randomUUID()
						: previous.claimToken,
				);
			} else if (
				before?.status === "in_progress" &&
				["timeout", "partial", "missing", "success"].includes(action)
			) {
				if (action === "success")
					extract.mockResolvedValueOnce({ skipped: false });
				else if (action === "missing")
					extract.mockRejectedValueOnce(new Error("Media not found"));
				else
					extract.mockRejectedValueOnce(
						action === "partial" ? new AggregateError([timeout()]) : timeout(),
					);
				previous = current;
				await worker["processJob"](current);
				const [timing] = await db
					.select({
						delay: sql<
							number | null
						>`extract(epoch from (available_at - (updated_at at time zone 'UTC')))::float8`,
					})
					.from(jobs)
					.where(eq(jobs.id, child.id));
				if (timing.delay !== null) {
					const base = 5 * 2 ** (before.retryCount ?? 0);
					withinWindow =
						timing.delay >= base - 0.01 && timing.delay <= 2 * base + 0.01;
				}
			}
			const row = await repo.findById(child.id);
			const aggregate = await repo.findById(parent.id);
			const counts = aggregate?.payload;
			if (
				!counts ||
				typeof counts !== "object" ||
				!("failed" in counts) ||
				!("processed" in counts)
			)
				throw new Error("No batch counters");
			const eligible = !!(
				(await repo.peekPendingTypes())?.length ||
				(await repo.findPending(1)).length ||
				(await repo.claimPending(1)).length
			);
			observe("retry " + i, {
				status: row?.status,
				attempt: row?.attemptCount,
				retries: row?.retryCount ?? 0,
				delayed: !!row?.availableAt,
				parent: aggregate?.status,
				failed: counts.failed,
				processed: counts.processed,
				eligible,
				withinWindow,
			});
		}
	},
	check: (_history, trace, expected) => {
		for (const [i, value] of expected.entries()) {
			const violation = differs("retry " + i, LAW, trace[i]?.value, value);
			if (violation) return violation;
		}
		return pass;
	},
	calibrations: [
		{
			name: "premature failure",
			law: LAW,
			history: { fixed: "recover" },
			corrupt: (trace) =>
				trace.map((entry, i) =>
					i ? entry : { ...entry, value: { status: "failed" } },
				),
		},
	],
});

it("retains singleton admission and avoids terminal events while waiting", async () => {
	await db.delete(jobs);
	const input = {
		type: "tag_dictionary_refresh",
		payload: { trigger: "manual" },
	};
	await repo.createIfUnique(input);
	const [job] = await repo.claimPending(1);
	const publish = vi.spyOn(RealtimeEventBus, "publishJob");
	try {
		const run = new JobWorker(repo, async () => {
			throw Object.assign(new Error("busy"), { status: 503 });
		});
		await run["processJob"](job);
		expect((await repo.findById(job.id))?.status).toBe("pending");
		expect(await repo.createIfUnique(input)).toBeNull();
		expect(publish.mock.calls.map(([event]) => event)).toEqual(["job-retried"]);
	} finally {
		publish.mockRestore();
	}
});

it("starts a new budget on manual retry without reusing the attempt number", async () => {
	await db.delete(jobs);
	const { id } = await repo.create({
		type: "extract_embedding_vector",
		mediaSourceId: SOURCE,
		payload: { mediaId: MEDIA_IDS[0] },
	});
	const outcome = {
		status: "failed",
		retryable: true,
		error: "timeout",
	} as const;
	for (let attempt = 1; attempt <= 4; attempt++) {
		const [job] = await repo.claimPending(1);
		expect(await repo.finishAttempt(id, attempt, outcome, job.claimToken)).toBe(
			attempt === 4 ? "failed" : "pending",
		);
		if (attempt < 4)
			await db
				.update(jobs)
				.set({ availableAt: sql`clock_timestamp()` })
				.where(eq(jobs.id, id));
	}
	await call(jobsRouter.retry, { id });
	const [next] = await repo.claimPending(1);
	expect(next).toMatchObject({
		id,
		attemptCount: 5,
		retryCount: 0,
		availableAt: null,
	});
	expect(await repo.finishAttempt(id, 5, outcome, next.claimToken)).toBe(
		"pending",
	);
});

it("rejects scheduling with an expired token or an unsafe job type in storage", async () => {
	await db.delete(jobs);
	const outcome = {
		status: "failed",
		retryable: true,
		error: "timeout",
	} as const;
	await repo.create({ type: "processMedia" });
	const [unsafe] = await repo.claimPending(1);
	expect(
		await repo.finishAttempt(unsafe.id, 1, outcome, unsafe.claimToken),
	).toBe("failed");
	await repo.create({ type: "tag_dictionary_refresh" });
	const [expired] = await repo.claimPending(1);
	await db
		.update(jobs)
		.set({ leaseExpiresAt: sql`clock_timestamp()` })
		.where(eq(jobs.id, expired.id));
	expect(
		await repo.finishAttempt(expired.id, 1, outcome, expired.claimToken),
	).toBeNull();
	expect(await repo.findById(expired.id)).toMatchObject({
		status: "in_progress",
		retryCount: 0,
		availableAt: null,
	});
});

it.each([1, 3])(
	"retries %i failed preflight reads without replaying an unsafe processor",
	async (failures) => {
		await db.delete(jobs);
		await repo.create({ type: "downloadImage", mediaSourceId: SOURCE });
		const [job] = await repo.claimPending(1);
		const check = vi.spyOn(repo, "isCancellationRequested");
		for (let n = 0; n < failures; n++)
			check.mockRejectedValueOnce(new Error("database unavailable"));
		const run = vi.fn(async () => {});
		try {
			await new JobWorker(repo, run)["processJob"](job);
			expect(run).toHaveBeenCalledTimes(failures === 1 ? 1 : 0);
			expect(await repo.findById(job.id)).toMatchObject(
				failures === 1
					? { status: "completed" }
					: { status: "pending", retryCount: 1 },
			);
		} finally {
			check.mockRestore();
		}
	},
);
it("reports an active thumbnail conflict on manual retry", async () => {
	await db.delete(jobs);
	const item = {
		type: "generate_thumbnail",
		mediaSourceId: SOURCE,
		payload: { mediaId: MEDIA_IDS[0], size: 512 },
	};
	const failed = await repo.create({ ...item, status: "failed" });
	await repo.create(item);
	await expect(call(jobsRouter.retry, { id: failed.id })).rejects.toMatchObject(
		{ code: "CONFLICT" },
	);
});

it.each(["expired", "missing", "available"])(
	"checks %s restore input before requeue",
	async (state) => {
		await db.delete(jobs);
		const id = crypto.randomUUID();
		const inputPath = getInputPath(id, "ndjson");
		await repo.create({
			id,
			type: "source_restore",
			mediaSourceId: SOURCE,
			status: "failed",
			payload: { inputPath, mode: "ndjson" },
		});
		try {
			if (state !== "missing") {
				await mkdir(path.dirname(inputPath), { recursive: true });
				await writeFile(inputPath, "fixture");
				if (state === "expired") await utimes(inputPath, 1, 1);
			}
			if (state === "available") await call(jobsRouter.retry, { id });
			else
				await expect(call(jobsRouter.retry, { id })).rejects.toMatchObject({
					code: "BAD_REQUEST",
				});
			expect((await repo.findById(id))?.status).toBe(
				state === "available" ? "pending" : "failed",
			);
		} finally {
			await rm(inputPath, { force: true });
		}
	},
);

const manualLaw = "manual-retry-after-retirement";
oracleProperty({
	id: manualLaw,
	law: {
		statement:
			"After legacy retirement only the inspected failed attempt can re-enter the queue. A collision leaves both the new active run and the failed attempt unchanged.",
		authority: "#621",
		limits:
			"Real PGlite partitions. PostgreSQL rehearsal covers simultaneous admissions.",
	},
	owns: ["packages/backend/src/api/routers/jobs-router.ts"],
	histories: {
		arbitrary: fc.record({
			type: fc.constantFrom(
				"generate_thumbnail",
				"processMedia",
				"auto_tagging",
				"extract_ccip_vector",
				"extract_embedding_vector",
			),
			mode: fc.constantFrom("retry", "collision", "newer"),
		}),
		runs: 10,
		fixedSeeds: [621],
		fixed: [
			{
				name: "partition index",
				history: { type: "extract_ccip_vector", mode: "collision" },
			},
			{
				name: "stale request",
				history: { type: "generate_thumbnail", mode: "newer" },
			},
			{ name: "retry", history: { type: "processMedia", mode: "retry" } },
		],
	},
	model: ({ mode }) =>
		mode === "retry"
			? ["queued", "pending", 1]
			: mode === "collision"
				? ["conflict", "failed", 1]
				: ["stale", "failed", 2],
	driver: async ({ type, mode }, observe) => {
		await db.delete(jobs);
		const item = {
			type,
			mediaSourceId: SOURCE,
			payload: { mediaId: MEDIA_IDS[0], size: 512 },
		};
		const [snapshot] = await db
			.insert(jobs)
			.values({ ...item, status: "failed", attemptCount: 1 })
			.returning();
		if (mode === "collision") await db.insert(jobs).values(item);
		if (mode === "newer")
			await db
				.update(jobs)
				.set({ attemptCount: 2 })
				.where(eq(jobs.id, snapshot.id));
		const result = await retryStandaloneRun(db, snapshot);
		const row = await repo.findById(snapshot.id);
		const pending = await db
			.select()
			.from(jobs)
			.where(eq(jobs.status, "pending"));
		expect(pending).toHaveLength(mode === "newer" ? 0 : 1);
		observe("retry", [result.status, row?.status, row?.attemptCount]);
	},
	check: (_history, trace, model) =>
		differs("retry", manualLaw, trace[0]?.value, model) ?? pass,
	calibrations: [
		{
			name: "overwritten failure",
			law: manualLaw,
			history: { fixed: "stale request" },
			corrupt: (trace) =>
				trace.map((t) => ({ ...t, value: ["queued", "pending", 2] })),
		},
	],
});

const lifecycle = "shared-claimed-job-lifecycle";
oracleProperty({
	id: lifecycle,
	law: {
		statement:
			"Each dispatch invokes its processor once and publishes only successful current output. Cancellation wins before publication.",
		authority: "Shared job execution",
		limits: "Real queue transactions with simulated processors.",
	},
	owns: ["packages/backend/src/jobs/job-execution.ts#JobExecution.run"],
	histories: {
		arbitrary: fc.record({
			kind: fc.constantFrom(
				"downloadImage",
				"source_export",
				"source_restore",
				"processMedia",
				"generate_thumbnail",
				"auto_tagging",
				"extract_embedding_vector",
				"extract_ccip_vector",
				"tag_dictionary_refresh",
				"character_clustering",
				"region_tagging",
			),
			action: fc.constantFrom("success", "fail", "cancel", "expire"),
		}),
		runs: 22,
		fixedSeeds: [621],
		fixed: [
			{
				name: "late download",
				history: { kind: "downloadImage", action: "expire" },
			},
			{
				name: "cancel export",
				history: { kind: "source_export", action: "cancel" },
			},
		],
	},
	model: ({ action }) => [
		1,
		action === "success" ? 1 : 0,
		action === "expire"
			? "in_progress"
			: action === "cancel"
				? "cancelled"
				: action === "success"
					? "completed"
					: "failed",
	],
	driver: async ({ kind, action }, observe) => {
		await db.delete(jobs);
		await repo.create({ type: kind, mediaSourceId: SOURCE });
		const [job] = await repo.claimPending(1);
		let calls = 0,
			published = 0;
		await new JobWorker(repo, async (_, __, output) => {
			calls++;
			output.write = async () => {
				published++;
			};
			if (action === "fail") throw new Error("permanent");
			if (action === "expire" || action === "cancel")
				await db
					.update(jobs)
					.set(
						action === "expire"
							? { leaseExpiresAt: sql`clock_timestamp()` }
							: { cancelRequestedAt: sql`clock_timestamp()` },
					)
					.where(eq(jobs.id, job.id));
		})["processJob"](job);
		observe("finish", [
			calls,
			published,
			(await repo.findById(job.id))?.status,
		]);
	},
	check: (_history, trace, model) =>
		differs("finish", lifecycle, trace[0]?.value, model) ?? pass,
	calibrations: [
		{
			name: "published after expiry",
			law: lifecycle,
			history: { fixed: "late download" },
			corrupt: (trace) =>
				trace.map((t) => ({ ...t, value: [1, 1, "in_progress"] })),
		},
	],
});
