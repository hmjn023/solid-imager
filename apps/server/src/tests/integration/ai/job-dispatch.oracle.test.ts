import { createRepositories } from "@solid-imager/db";
import { activeRuns as jobs } from "@solid-imager/db";
import { mediaSources } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import { beforeAll, it, expect, vi } from "vitest";
import { db } from "@solid-imager/backend/db";
import { JobWorker } from "@solid-imager/backend/jobs/job-worker";
import {
	configureThumbnailJobHandlers,
	processJob,
} from "@solid-imager/backend/services/job-dispatch-service";
const ccipHandler = vi.hoisted(() => vi.fn());
vi.mock("@solid-imager/backend/jobs/ccip-jobs", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@solid-imager/backend/jobs/ccip-jobs")
	>()),
	processCcipExtractionJob: ccipHandler,
}));
const repo = createRepositories(() => db, console).job;
const worker = new JobWorker(repo, processJob);
const SOURCE = "11111111-1111-4111-8111-111111111111";
const thumbnail = vi.fn(async () => {});
beforeAll(async () => {
	configureThumbnailJobHandlers({ processThumbnailGenerationJob: thumbnail });
	await db.insert(mediaSources).values({
		id: SOURCE,
		name: "fixture",
		type: "local",
		connectionInfo: { path: "/unused" },
	});
});
const INVALID = {
	unknown: { type: "future_job", payload: {} },
	malformed: { type: "extract_ccip_vector", payload: "{broken" },
	missing: { type: "generate_thumbnail", payload: { size: 256 } },
	chunk: {
		type: "extract_ccip_vector",
		payload: { mediaIds: [SOURCE, "invalid"] },
	},
	ambiguous: {
		type: "extract_ccip_vector",
		payload: { mediaId: SOURCE, mediaIds: [SOURCE] },
	},
};
const LAW = "invalid-job-terminal-accounting";
oracleProperty({
	id: LAW,
	law: {
		statement:
			"Reject invalid work before invoking handlers, count each failed item once, and wait for siblings.",
		authority: "Worker dispatch (#619)",
		limits: "Small sibling batches in PGlite.",
	},
	owns: ["packages/backend/src/services/job-dispatch-service.ts#processJob"],
	histories: {
		arbitrary: fc.array(
			fc.constantFrom("unknown", "malformed", "missing", "chunk", "ambiguous"),
			{ minLength: 1, maxLength: 4 },
		),
		runs: 12,
		fixedSeeds: [619],
		fixed: [
			{ name: "siblings", history: ["unknown", "chunk", "missing"] },
			{ name: "broken JSON", history: ["malformed"] },
			{ name: "ambiguous CCIP", history: ["ambiguous"] },
		],
	},
	model: (history) => {
		let failed = 0;
		return history.map((key, i) => {
			failed += key === "chunk" ? 2 : 1;
			return {
				status: "failed",
				failed,
				parent: i === history.length - 1 ? "failed" : "in_progress",
				terminal: true,
				replay: null,
				handlerCalls: 0,
			};
		});
	},
	driver: async (history, observe) => {
		await db.delete(jobs);
		thumbnail.mockClear();
		ccipHandler.mockClear();
		const parent = await repo.create({
			type: "batch_ccip_parent",
			status: "in_progress",
			payload: {
				total: history.length + history.filter((key) => key === "chunk").length,
				failed: 0,
				processed: 0,
			},
		});
		const ids: string[] = [];
		for (const key of history)
			ids.push(
				(
					await repo.create({
						...INVALID[key],
						parentId: parent.id,
						mediaSourceId: SOURCE,
					})
				).id,
			);
		// UPDATE RETURNING does not guarantee the claim order.
		const claimed = await repo.claimPending(history.length);
		for (const [i, id] of ids.entries()) {
			const job = claimed.find((candidate) => candidate.id === id);
			if (!job) throw new Error("Missing claimed child");
			await worker["processJob"](job);
			const replay = await repo.finishAttempt(
				job.id,
				1,
				{ status: "failed", error: "duplicate" },
				job.claimToken,
			);
			const child = await repo.findById(job.id);
			const row = await repo.findById(parent.id);
			const payload = row?.payload;
			observe("item " + i, {
				status: child?.status,
				failed:
					payload && typeof payload === "object" && "failed" in payload
						? payload.failed
						: null,
				parent: row?.status,
				terminal:
					!!child?.finishedAt &&
					!!child.error &&
					!child.claimToken &&
					!child.leaseExpiresAt &&
					!child.availableAt &&
					child.retryCount === 0,
				replay,
				handlerCalls:
					thumbnail.mock.calls.length + ccipHandler.mock.calls.length,
			});
		}
	},
	check: (_history, trace, expected) => {
		for (const [i, value] of expected.entries()) {
			const failure = differs("item " + i, LAW, trace[i]?.value, value);
			if (failure) return failure;
		}
		return pass;
	},
	calibrations: [
		{
			name: "invalid work succeeded",
			law: LAW,
			history: { fixed: "siblings" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: { status: "completed" },
				})),
		},
	],
});
it("settles a damaged import stage from the stored target relationship", async () => {
	await db.delete(jobs);
	const parent = await repo.create({
		type: "import_batch_parent",
		status: "in_progress",
		payload: { total: 1, processed: 0, failed: 0 },
	});
	const target = await repo.create({
		type: "import_batch_target",
		status: "in_progress",
		parentId: parent.id,
		payload: {},
	});
	await repo.create({
		type: "processMedia",
		parentId: target.id,
		mediaSourceId: SOURCE,
		payload: null,
	});
	const [stage] = await repo.claimPending(1);
	await worker["processJob"](stage);
	expect(await repo.findById(target.id)).toMatchObject({ status: "failed" });
	expect(await repo.findById(parent.id)).toMatchObject({
		status: "failed",
		payload: { failed: 1 },
	});
});

it("does not abandon valid peers when a JSONB string is not serialized JSON", async () => {
	await db.delete(jobs);
	thumbnail.mockClear();
	ccipHandler.mockClear();
	const bad = await repo.create({
		...INVALID.malformed,
		mediaSourceId: SOURCE,
	});
	const good = await repo.create({
		type: "generate_thumbnail",
		mediaSourceId: SOURCE,
		payload: { mediaId: SOURCE, size: 512 },
	});
	const claimed = await repo.claimPending(2);
	expect(claimed).toHaveLength(2);
	for (const job of claimed) await worker["processJob"](job);
	expect(await repo.findById(bad.id)).toMatchObject({
		status: "failed",
		retryCount: 0,
	});
	expect(await repo.findById(good.id)).toMatchObject({ status: "completed" });
	expect(thumbnail).toHaveBeenCalledTimes(1);
});

it.each([1, 2])(
	"keeps %i early failures while dispatch is still counting",
	async (total) => {
		await db.delete(jobs);
		const parent = await repo.create({
			type: total === 1 ? "bulk_tagging_parent" : "batch_ccip_parent",
			status: "in_progress",
			payload: { total: 0, processed: 0, failed: 0 },
		});
		await repo.create({
			type: total === 1 ? "bulk_tagging_dispatch" : "batch_ccip_dispatch",
			parentId: parent.id,
			status: "in_progress",
		});
		await repo.create({
			type: total === 1 ? "auto_tagging" : "extract_ccip_vector",
			parentId: parent.id,
			mediaSourceId: SOURCE,
			payload:
				total === 1
					? { mediaId: SOURCE }
					: { mediaIds: [SOURCE, crypto.randomUUID()] },
		});
		const [job] = await repo.claimPending(1);
		await repo.finishAttempt(
			job.id,
			1,
			{ status: "failed", error: "invalid input" },
			job.claimToken,
		);
		expect(await repo.setBatchTotal(parent.id, total)).toMatchObject({
			total,
			processed: 0,
			failed: total,
		});
	},
);
