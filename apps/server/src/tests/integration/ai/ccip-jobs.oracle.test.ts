vi.mock("@solid-imager/backend/jobs/media-tickets", () => ({
	processMediaTicket: async (
		job: { mediaSourceId: string },
		_output: unknown,
		plan: { targets: { mediaId: string }[]; force: boolean },
	) => {
		await vectors.extract(
			job.mediaSourceId,
			plan.targets[0].mediaId,
			plan.force,
		);
	},
}));
import { migrateSavedBatches } from "@solid-imager/backend/services/ai-batch-targets";
import { extractionPayloadSchema } from "@solid-imager/backend/jobs/job-payloads";
import { eq } from "drizzle-orm";
import { call } from "@orpc/server";
import { createRepositories } from "@solid-imager/db";
import { activeRuns as jobs } from "@solid-imager/db";
import { mediaSources, medias } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import { beforeAll, afterEach, expect, it, vi } from "vitest";
import { aiRouter } from "@solid-imager/backend/api/routers/ai-router";
import { db } from "@solid-imager/backend/db";
import { services } from "@solid-imager/backend/service-registry";
import { JobWorker } from "@solid-imager/backend/jobs/job-worker";
import { processJob } from "@solid-imager/backend/services/job-dispatch-service";
import { prepareVectorAttempt } from "@solid-imager/backend/jobs/vector-attempt";
async function simulateCcip(
	job: import("@solid-imager/core/jobs").Job,
	output?: import("@solid-imager/core/jobs").JobOutput,
) {
	const { mediaId, force } = extractionPayloadSchema.assert(job.payload);
	const source = job.mediaSourceId;
	if (!source) throw new Error("Missing source");
	await vectors.extract(
		source,
		mediaId,
		force,
		await prepareVectorAttempt(job, source, [mediaId], output),
	);
}

const vectors = vi.hoisted(() => ({
	getStatus: vi.fn(),
	getMetadataMany: vi.fn(),
	extract: vi.fn(),
}));
vi.mock("@solid-imager/backend/services/ccip-vector-service", () => ({
	ccipVectorService: vectors,
}));
const source = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const mediaId = "20000000-0000-4000-8000-000000000001";
const neighbor = "20000000-0000-4000-8000-000000000002";
const third = "20000000-0000-4000-8000-000000000003";
const repo = createRepositories(() => db, console).job;
async function savedBatch(
	parent: Parameters<typeof repo.create>[0],
	dispatcher: Parameters<typeof repo.create>[0],
) {
	const root = await repo.create(parent);
	await repo.create({ ...dispatcher, parentId: root.id });
	return root;
}
beforeAll(async () => {
	// Exercise pre-cutover dispatch and unknown types. Dedicated storage rejects unknown partitions.
	services.registerJobRepository(repo);
	await db.insert(mediaSources).values(
		[source, other].map((id) => ({
			id,
			name: id,
			type: "local" as const,
			connectionInfo: { path: "/unused" },
		})),
	);
});
afterEach(async () => {
	await db.delete(jobs);
	await db.delete(medias);
});

const action = fc.record({
	shape: fc.constantFrom(
		"single",
		"obsolete",
		"batch",
		"unrelated",
		"foreign",
		"otherType",
		"legacy",
	),
	status: fc.constantFrom(
		"pending",
		"in_progress",
		"failed",
		"completed",
		"cancelled",
	),
});
const law = "ccip-status-by-source-and-member";
const idAt = (index: number) =>
	"30000000-0000-4000-8000-" + String(index + 1).padStart(12, "0");
oracleProperty({
	id: law,
	law: {
		statement:
			"A missing vector reflects the latest extraction for the same source and exact media ID, including chunk members. Existing vectors retain their own status.",
		authority: "ccipVectorStatus and migrateSavedBatches",
		limits: "PGlite with simulated vector availability. No inference.",
	},
	owns: ["packages/backend/src/api/routers/ai-router.ts#ccipVectorStatus"],
	histories: {
		arbitrary: fc.record({
			vector: fc.constantFrom("missing", "ready", "stale"),
			actions: fc.array(action, { minLength: 1, maxLength: 7 }),
		}),
		runs: 30,
		fixedSeeds: [619],
		fixed: [
			{
				name: "second member in a pending batch",
				history: {
					vector: "missing",
					actions: [{ shape: "batch", status: "pending" }],
				},
			},
			{
				name: "later failures and cancellation replace single requests",
				history: {
					vector: "missing",
					actions: [
						{ shape: "single", status: "pending" },
						{ shape: "obsolete", status: "failed" },
						{ shape: "batch", status: "failed" },
						{ shape: "foreign", status: "pending" },
						{ shape: "unrelated", status: "pending" },
						{ shape: "legacy", status: "cancelled" },
					],
				},
			},
		],
	},
	model: ({ vector, actions }) => {
		let current: { status: string; jobId?: string; error?: string } = {
			status: vector,
		};
		return actions.map(({ shape, status }, index) => {
			if (
				vector === "missing" &&
				["single", "batch", "legacy"].includes(shape)
			) {
				const jobId = idAt(index);
				current =
					status === "failed"
						? { status, jobId, error: "fixture failure" }
						: status === "pending" || status === "in_progress"
							? { status: "processing", jobId }
							: { status: "missing" };
			}
			return current;
		});
	},
	driver: async ({ vector, actions }, observe) => {
		await db.delete(jobs);
		vectors.getStatus.mockResolvedValue({ status: vector });
		for (const [index, { shape, status }] of actions.entries()) {
			const batch = { mediaIds: [neighbor, mediaId] };
			await db.insert(jobs).values({
				id: idAt(index),
				type: shape === "otherType" ? "auto_tagging" : "extract_ccip_vector",
				mediaSourceId: shape === "foreign" ? other : source,
				status,
				createdAt: new Date(1700000000000 + Math.floor(index / 2)),
				payload:
					shape === "legacy"
						? JSON.stringify(batch)
						: shape === "single"
							? JSON.stringify({ mediaId })
							: shape === "obsolete"
								? { mediaId, vectorRevision: "old-" + index }
								: shape === "unrelated"
									? { mediaIds: [neighbor] }
									: batch,
				error: status === "failed" ? "fixture failure" : null,
			});
			observe(
				"lookup " + index,
				await call(aiRouter.ccipVectorStatus, {
					mediaSourceId: source,
					mediaId,
				}),
			);
		}
	},
	check: (history, trace, expected) => {
		for (const [index, value] of expected.entries()) {
			const violation = differs(
				"lookup " + index,
				law,
				trace[index]?.value,
				value,
			);
			if (violation) return violation;
		}
		return pass;
	},
	calibrations: [
		{
			name: "detect omitted batch member",
			law,
			history: { fixed: "second member in a pending batch" },
			corrupt: (trace) =>
				trace.map((entry) => ({ ...entry, value: { status: "missing" } })),
		},
	],
});

it.each([
	{ count: 0, saved: false },
	{ count: 3, saved: false },
	{ count: 0, saved: true },
	{ count: 3, saved: true },
])(
	"counts each of $count items once across sources (resume saved dispatcher: $saved)",
	async ({ count, saved }) => {
		const rows = [mediaId, neighbor, third]
			.slice(0, count)
			.map((id, index) => ({
				id,
				mediaSourceId: index === 2 ? other : source,
				filePath: id,
				fileName: id,
				mediaType: "image" as const,
				width: 2,
				height: 2,
			}));
		if (rows.length) await db.insert(medias).values(rows);
		const jobId = saved
			? (
					await savedBatch(
						{
							type: "batch_ccip_parent",
							status: "in_progress",
							payload: { total: 0, processed: 0, failed: 0, force: true },
						},
						{ type: "batch_ccip_dispatch", payload: { force: true } },
					)
				).id
			: (await call(aiRouter.startBatchCcipExtraction, { force: true })).jobId;
		if (saved) {
			await migrateSavedBatches(db);
			await migrateSavedBatches(db);
		} else
			expect(
				await repo.claimPending(1, { includeTypes: ["batch_ccip_dispatch"] }),
			).toEqual([]);
		const children = await repo.claimPending(2, {
			includeTypes: ["extract_ccip_vector"],
			poolLimit: 2,
			groupAi: true,
			preferStandalone: true,
		});
		expect(children).toHaveLength(count);
		if (count) {
			const find = (id: string) =>
				children.find(
					(child) =>
						extractionPayloadSchema.assert(child.payload).mediaId === id,
				);
			const first = find(mediaId);
			const failed = find(neighbor);
			const success = find(third);
			if (!first || !failed || !success)
				throw new Error("Expected one job per image");
			expect(first.claimToken).toBe(failed.claimToken);
			expect(first.claimToken).not.toBe(success.claimToken);
			expect([
				first.mediaSourceId,
				failed.mediaSourceId,
				success.mediaSourceId,
			]).toEqual([source, source, other]);
			vectors.extract
				.mockResolvedValueOnce({ skipped: false })
				.mockRejectedValueOnce(new Error("infer"));
			await simulateCcip(first);
			await repo.finishAttempt(
				first.id,
				1,
				{ status: "completed", result: null },
				first.claimToken,
			);
			await expect(simulateCcip(failed)).rejects.toThrow("infer");
			await repo.finishAttempt(
				failed.id,
				1,
				{ status: "failed", error: "infer" },
				failed.claimToken,
			);
			expect(await repo.findById(jobId)).toMatchObject({
				status: "in_progress",
				payload: { total: 3, processed: 1, failed: 1 },
			});
			vectors.getStatus.mockImplementation((_source: string, id: string) =>
				Promise.resolve({ status: id === mediaId ? "ready" : "missing" }),
			);
			expect(
				await call(aiRouter.ccipVectorStatus, {
					mediaSourceId: source,
					mediaId,
				}),
			).toMatchObject({ status: "ready" });
			expect(
				await call(aiRouter.ccipVectorStatus, {
					mediaSourceId: source,
					mediaId: neighbor,
				}),
			).toEqual({ status: "failed", jobId: failed.id, error: "infer" });
			vectors.extract.mockResolvedValue({ skipped: false });
			await simulateCcip(success);
			await repo.finishAttempt(
				success.id,
				1,
				{
					status: "completed",
					result: null,
				},
				success.claimToken,
			);
		}
		expect(await repo.findById(jobId)).toMatchObject({
			status: count ? "failed" : "completed",
			payload: {
				total: count,
				processed: count ? 2 : 0,
				failed: count ? 1 : 0,
			},
		});
	},
);

it.each(["extract_ccip_vector", "unknown_job"])(
	"fails %s without trusting a previous attempt's contribution",
	async (type) => {
		const parent = await repo.create({
			type: "batch_ccip_parent",
			status: "in_progress",
			payload: { total: 1, processed: 0, failed: 0, itemized: true },
		});
		const child = await repo.create({
			type,
			parentId: (
				await repo.create({
					type: "import_batch_target",
					status: "in_progress",
					parentId: parent.id,
				})
			).id,
			mediaSourceId: source,
			payload: { mediaIds: [] },
		});
		await repo.claimPending(1);
		await db
			.update(jobs)
			.set({ leaseExpiresAt: new Date(0) })
			.where(eq(jobs.status, "in_progress"));
		await repo.requeueStaleInProgress();
		const [retried] = await repo.claimPending(1);
		expect(retried.attemptCount).toBe(2);
		const worker = new JobWorker(repo, processJob);
		await worker["processJob"](retried);
		expect(await repo.findById(child.id)).toMatchObject({
			status: "failed",
			error:
				type === "unknown_job"
					? "Unsupported job type"
					: expect.stringContaining("mediaIds"),
		});
		expect(await repo.findById(parent.id)).toMatchObject({
			status: "failed",
			payload: { failed: 1, processed: 0 },
		});
	},
);

it("resumes after a dispatch interruption between pages and processes each member once", async () => {
	await db.insert(medias).values(
		[mediaId, neighbor].map((id) => ({
			id,
			mediaSourceId: source,
			filePath: id,
			fileName: id,
			mediaType: "image" as const,
			width: 2,
			height: 2,
		})),
	);
	const parent = await savedBatch(
		{
			type: "batch_ccip_parent",
			status: "in_progress",
			payload: { total: 0, processed: 0, failed: 0 },
		},
		{ type: "batch_ccip_dispatch", payload: { batchSize: 1 } },
	);
	const first = await repo.create({
		type: "extract_ccip_vector",
		mediaSourceId: source,
		parentId: parent.id,
		payload: { mediaId },
		attemptCount: 1,
	});
	await migrateSavedBatches(db);
	await migrateSavedBatches(db);
	expect(await repo.findById(first.id)).toMatchObject({
		attemptCount: 1,
		payload: { importBatchId: parent.id },
	});
	const worker = new JobWorker(repo, processJob);
	const children = await repo.claimPending(10);
	expect(children).toHaveLength(2);
	vectors.extract.mockClear().mockResolvedValue({ skipped: false });
	for (const child of children) await worker["processJob"](child);
	expect(vectors.extract).toHaveBeenCalledTimes(2);
	expect(vectors.extract.mock.calls.map((args) => args[1])).toEqual(
		expect.arrayContaining([mediaId, neighbor]),
	);
	expect(await repo.findById(parent.id)).toMatchObject({
		status: "completed",
		payload: { total: 2, processed: 2, failed: 0 },
	});
});

const batchLaw = "ccip-aggregate-until-last-child";
oracleProperty({
	id: batchLaw,
	law: {
		statement:
			"Migrating twice splits saved chunks exactly once. Each image contributes its own result and only the last item closes the batch.",
		authority: "CCIP parent item counts and worker completion",
		limits:
			"Sequential child commits in PGlite. PostgreSQL rehearsal covers simultaneous commits.",
	},
	owns: ["packages/backend/src/jobs/media-tickets.ts#processMediaTicket"],
	histories: {
		arbitrary: fc.array(
			fc.array(fc.boolean(), { minLength: 1, maxLength: 4 }),
			{ minLength: 1, maxLength: 4 },
		),
		runs: 15,
		fixedSeeds: [619],
		fixed: [
			{ name: "mixed then successful", history: [[true, false], [true]] },
			{ name: "last chunk failed", history: [[true], [false]] },
		],
	},
	model: (chunks) => {
		const total = chunks.flat().length;
		return chunks.map((_, index) => {
			const done = chunks.slice(0, index + 1).flat();
			const processed = done.filter(Boolean).length;
			const failed = done.length - processed;
			return {
				status:
					done.length < total ? "in_progress" : failed ? "failed" : "completed",
				payload: { total, processed, failed },
			};
		});
	},
	driver: async (chunks, observe) => {
		await db.delete(jobs);
		const parent = await repo.create({
			type: "batch_ccip_parent",
			status: "in_progress",
			payload: { total: chunks.flat().length, processed: 0, failed: 0 },
		});
		let offset = 0;
		for (const [index, chunk] of chunks.entries()) {
			await repo.create({
				id: idAt(index),
				type: "extract_ccip_vector",
				parentId: parent.id,
				mediaSourceId: source,
				payload: { mediaIds: chunk.map(() => idAt(offset++)) },
			});
		}
		await migrateSavedBatches(db);
		await migrateSavedBatches(db);
		const children = await repo.claimPending(offset + 1);
		if (children.length !== offset) throw new Error("Wrong item count");
		const worker = new JobWorker(repo, processJob);
		offset = 0;
		for (const [index, chunk] of chunks.entries()) {
			for (const success of chunk) {
				const mediaId = idAt(offset++);
				const child = children.find(
					(job) =>
						extractionPayloadSchema.assert(job.payload).mediaId === mediaId,
				);
				if (!child) throw new Error("Missing saved media");
				if (success) vectors.extract.mockResolvedValueOnce({ skipped: false });
				else vectors.extract.mockRejectedValueOnce(new Error("fixture"));
				await worker["processJob"](child);
			}
			const row = await repo.findById(parent.id);
			if (!row) throw new Error("Missing parent");
			const { total, processed, failed } = row.payload as {
				total: number;
				processed: number;
				failed: number;
			};
			observe("chunk " + index, {
				status: row?.status,
				payload: { total, processed, failed },
			});
		}
	},
	check: (_history, trace, expected) => {
		for (const [index, value] of expected.entries()) {
			const violation = differs(
				"chunk " + index,
				batchLaw,
				trace[index]?.value,
				value,
			);
			if (violation) return violation;
		}
		return pass;
	},
	calibrations: [
		{
			name: "detect premature parent failure",
			law: batchLaw,
			history: { fixed: "mixed then successful" },
			corrupt: (trace) =>
				trace.map((entry, index) =>
					index
						? entry
						: {
								...entry,
								value: {
									status: "failed",
									payload: { total: 3, processed: 1, failed: 1 },
								},
							},
				),
		},
	],
});

it("reports standalone CCIP work without exposing local inputs or inventing a job ID", async () => {
	await db.insert(medias).values({
		id: mediaId,
		mediaSourceId: source,
		fileName: "x",
		filePath: "x",
		mediaType: "image",
		width: 1,
		height: 1,
	});
	const states = createRepositories(() => db, console).mediaProcessing;
	await states.request(mediaId, {
		kind: "ccip",
		schemaVersion: 1,
		embeddingVersion: 1,
		dimensions: 768,
		model: "test",
		modelRevision: "1",
		provider: "cpu",
		device: null,
	});
	const input = { mediaId, mediaSourceId: source };
	vectors.getStatus.mockResolvedValue({ status: "missing" });
	expect(await call(aiRouter.ccipVectorStatus, input)).toEqual({
		status: "processing",
	});
	const claim = await states.claim(["ccip"]);
	if (!claim) throw new Error("Missing CCIP claim");
	await states.fail(claim, "private/path", false);
	expect(await call(aiRouter.ccipVectorStatus, input)).toEqual({
		status: "failed",
		error: "CCIP vector extraction failed",
	});
});

it.each(["ready", "stale", "missing"])(
	"reports a current failure ahead of a %s vector and an obsolete job",
	async (status) => {
		const { defaultAppConfig } = await import("@solid-imager/core/config");
		const { mediaTask } =
			await import("@solid-imager/backend/jobs/media-tasks");
		const states = createRepositories(() => db, console).mediaProcessing;
		await db.insert(medias).values({
			id: mediaId,
			mediaSourceId: source,
			filePath: "test",
			fileName: "test",
			mediaType: "image",
			width: 1,
			height: 1,
		});
		await states.request(mediaId, mediaTask("ccip", defaultAppConfig));
		const claim = await states.claim(["ccip"]);
		if (!claim) throw new Error("Expected claim");
		await states.fail(claim, "current", false);
		vectors.getStatus.mockResolvedValue({ status });
		await db.insert(jobs).values({
			type: "extract_ccip_vector",
			status: "failed",
			mediaSourceId: source,
			payload: { mediaId, vectorRevision: "obsolete" },
			error: "stale",
			updatedAt: new Date(Date.now() + 10000),
		});
		expect(
			await call(aiRouter.ccipVectorStatus, { mediaSourceId: source, mediaId }),
		).toEqual({ status: "failed", error: "CCIP vector extraction failed" });
	},
);
