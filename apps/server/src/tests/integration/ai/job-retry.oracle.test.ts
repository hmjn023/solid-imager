import { call } from "@orpc/server";
import { jobsRouter } from "~/infrastructure/api/routers/jobs-router";
import { createRepositories } from "@solid-imager/db";
import { jobs, mediaSources } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import fc from "fast-check";
import { beforeAll, it, expect, vi } from "vitest";
import { db } from "~/infrastructure/db";
import { services } from "~/infrastructure/service-registry";
import { JobWorker } from "~/infrastructure/jobs/job-worker";
import { processJob } from "~/infrastructure/services/job-dispatch-service";
import { RealtimeEventBus } from "~/infrastructure/events/realtime-event-bus";

const extractBatch = vi.hoisted(() => vi.fn());
vi.mock("~/infrastructure/services/ccip-vector-service", () => ({
	ccipVectorService: { extractBatch },
}));
const source = "11111111-1111-4111-8111-111111111111";
const mediaIds = [
	"21111111-1111-4111-8111-111111111111",
	"31111111-1111-4111-8111-111111111111",
];
const repo = createRepositories(() => db, console).job;
const worker = new JobWorker(repo, processJob);
beforeAll(async () => {
	services.registerJobRepository(repo);
	await db.insert(mediaSources).values({
		id: source,
		name: "local",
		type: "local",
		connectionInfo: { path: "/unused" },
	});
});
const timeout = () =>
	Object.assign(new Error("fixture timeout"), { code: "ETIMEDOUT" });
const law = "automatic-retry-eligibility-and-accounting";
const actions = fc.constantFrom(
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
	id: law,
	law: {
		statement:
			"Delay transient failures up to three times. Only due jobs are visible to polling. Settle an item once, on success, cancellation or terminal failure.",
		authority: "Worker retry and batch progress (#619)",
		limits:
			"PGlite, simulated inference and database deadlines. No actual waiting.",
	},
	owns: [
		"src/infrastructure/jobs/job-worker.ts#processJob",
		"src/infrastructure/jobs/ccip-jobs.ts#processCcipExtractionJob",
	],
	histories: {
		arbitrary: fc.array(actions, { minLength: 1, maxLength: 14 }),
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
					processed = 2;
				} else if (action !== "missing" && retries < 3) {
					status = "pending";
					retries++;
				} else {
					status = "failed";
					processed = action === "partial" ? 1 : 0;
					failed = 2 - processed;
				}
			}
			const parent =
				status === "cancelled"
					? "failed"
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
			payload: { total: 2, processed: 0, failed: 0 },
		});
		const child = await repo.create({
			parentId: parent.id,
			mediaSourceId: source,
			type: "extract_ccip_vector",
			payload: { mediaIds },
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
				const ok = { status: "fulfilled", value: {} };
				const transient = { status: "rejected", reason: timeout() };
				if (action === "timeout") extractBatch.mockRejectedValueOnce(timeout());
				else if (action === "missing")
					extractBatch.mockRejectedValueOnce(new Error("Media not found"));
				else
					extractBatch.mockResolvedValueOnce([
						ok,
						action === "partial" ? transient : ok,
					]);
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
			const violation = differs("retry " + i, law, trace[i]?.value, value);
			if (violation) return violation;
		}
		return pass;
	},
	calibrations: [
		{
			name: "premature failure",
			law,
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
		mediaSourceId: source,
		payload: { mediaId: mediaIds[0] },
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
