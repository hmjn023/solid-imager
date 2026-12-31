import { migrateSavedBatches } from "@solid-imager/backend/services/ai-batch-targets";
import { retireTestJobs } from "@solid-imager/db/testing";
import fs from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { beforeAll, afterAll, it, expect, vi } from "vitest";
import { oracleProperty, pass, differs } from "@tanstack/oracles";
import * as fc from "fast-check";
import { eq } from "drizzle-orm";
import { defaultAppConfig } from "@solid-imager/core/config";
import type { Job, JobOutput } from "@solid-imager/core/jobs";
import { CCIP_MODEL, CCIP_EMBEDDING_VERSION } from "@solid-imager/core/search";
import { requireJobTransaction } from "@solid-imager/db";
import { activeRuns as jobs } from "@solid-imager/db";
import {
	mediaSources,
	medias,
	mediaGenerationInfo,
	mediaProcessingStates,
	ccipEmbeddings,
	CCIP_VECTOR_DIMENSIONS,
} from "@solid-imager/db/schema";
import { db } from "@solid-imager/backend/db";
import { JobWorker } from "@solid-imager/backend/jobs/job-worker";
import {
	JobRepository,
	MediaProcessingRepository as states,
} from "@solid-imager/backend/db/repositories";
import {
	mediaTasks,
	requestMediaProcessing,
} from "@solid-imager/backend/jobs/media-tasks";
import {
	getThumbnailPath,
	queueThumbnailGeneration,
} from "@solid-imager/backend/jobs/thumbnails";

const config = structuredClone(defaultAppConfig);
const source = crypto.randomUUID(),
	id = crypto.randomUUID();
let dir: string;
let generation = 0;
let switchEndpoint = false;
let metadataError = false;
let thumbnailError = false;
let lastForce: boolean | undefined;
let lastSkip: boolean | undefined;

vi.mock("@solid-imager/backend/service-registry", () => ({
	services: {
		getConfigService: () => ({
			getConfig: () => config,
			get aiGeneration() {
				return generation;
			},
		}),
		getJobRepository: () => ({ requestMediaProcessing }),
		getImageProcessor: () => ({
			extractMetadata: async (_: string, strict: boolean) => {
				if (metadataError && strict) throw new Error("Cannot read");
				return { prompt: "test", tags: [] };
			},
		}),
	},
}));
vi.mock("@solid-imager/backend/processing/image-processor", () => ({
	ImageProcessor: {
		generateThumbnail: async (from: string, to: string) => {
			if (thumbnailError) throw new Error("EACCES");
			await fs.copyFile(from, to);
		},
	},
}));
vi.mock("@solid-imager/backend/services/tagging-service", () => ({
	taggingService: {
		getTagsForMedia: async (
			_: string,
			mediaId: string,
			options: { output: JobOutput; cacheOnly?: boolean; skipCache?: boolean },
		) => {
			if (options.cacheOnly) return null;
			lastSkip = options.skipCache;
			if (switchEndpoint) generation += 2;

			options.output.write = async (tx) => {
				await requireJobTransaction(tx)
					.update(medias)
					.set({ description: "tagged" })
					.where(eq(medias.id, mediaId));
			};
		},
	},
}));
vi.mock("@solid-imager/backend/services/ccip-vector-service", () => ({
	ccipVectorService: {
		computeRecord: async (
			mediaSourceId: string,
			mediaId: string,
			force: boolean,
		) => {
			lastForce = force;
			return {
				mediaId,
				mediaSourceId,
				model: CCIP_MODEL,
				embeddingVersion: CCIP_EMBEDDING_VERSION,
				vector: Array.from({ length: CCIP_VECTOR_DIMENSIONS }, () => 0.01),
				extractedAt: new Date(),
				mediaModifiedAt: new Date(0),
			};
		},
	},
}));
beforeAll(async () => {
	await retireTestJobs(db);
	dir = await fs.mkdtemp(path.join(tmpdir(), "media-tasks-"));
	config.storage.thumbnailDir = path.join(dir, "cache");
	config.jobs.enableAutoEmbeddingExtraction = false;
	await fs.writeFile(path.join(dir, "input"), "content");
	await db.insert(mediaSources).values({
		id: source,
		name: "test",
		type: "local",
		connectionInfo: { path: dir },
	});
	await db.insert(medias).values({
		id,
		mediaSourceId: source,
		fileName: "input",
		filePath: "input",
		mediaType: "image",
		width: 1,
		height: 1,
		modifiedAt: new Date(0),
	});
});
afterAll(async () => {
	await db.delete(mediaSources).where(eq(mediaSources.id, source));
	if (dir) await fs.rm(dir, { recursive: true, force: true });
});
const LAW = "standalone-media-dispatch";
oracleProperty({
	id: LAW,
	law: {
		statement:
			"Standalone media dispatch runs enabled stages without a generic job and coalesces duplicates.",
		authority: "#620",
		limits: "PGlite and filesystem with deterministic extractors.",
	},
	owns: ["packages/backend/src/jobs/media-tasks.ts"],
	histories: {
		arbitrary: fc.record({
			tag: fc.boolean(),
			ccip: fc.boolean(),
			skip: fc.boolean(),
		}),
		runs: 5,
		fixedSeeds: [620],
		fixed: [{ name: "all", history: { tag: true, ccip: true, skip: false } }],
	},
	model: ({ tag, ccip, skip }) => ({
		ready: [
			"thumbnail",
			...(skip ? [] : ["metadata"]),
			...(tag && !skip ? ["tagging"] : []),
			...(ccip ? ["ccip"] : []),
		].sort(),
		jobs: 0,
	}),
	driver: async ({ tag, ccip, skip }, observe) => {
		config.jobs.enableAutoTagging = tag;
		config.jobs.enableAutoCcipExtraction = ccip;
		await db.delete(mediaProcessingStates);
		await db.delete(mediaGenerationInfo);
		await db.delete(ccipEmbeddings);
		await db.update(medias).set({ description: null }).where(eq(medias.id, id));
		for (const size of [256, 512] as const)
			await fs.rm(getThumbnailPath(source, id, size), { force: true });
		const request = () =>
			requestMediaProcessing(source.toUpperCase(), id, {
				skipMetadataExtraction: skip,
			});
		await request();
		for (const kind of ["metadata", "thumbnail", "tagging", "ccip"] as const) {
			const claim = await states.claim([kind]);
			if (!claim) continue;
			await request();
			await mediaTasks.run(claim);
		}
		await request();
		const rows = await states.list(id);
		observe("state", {
			ready: rows
				.filter((r) => r.status === "ready" && r.attemptCount === 1)
				.map((r) => r.input.task.kind)
				.sort(),
			jobs: (await db.select().from(jobs)).length,
		});
		if (!skip)
			expect((await db.select().from(mediaGenerationInfo))[0].prompt).toBe(
				"test",
			);
		if (tag && !skip)
			expect((await db.select().from(medias))[0].description).toBe("tagged");
		if (ccip) expect(await db.select().from(ccipEmbeddings)).toHaveLength(1);
		expect(await fs.readFile(getThumbnailPath(source, id, 256), "utf8")).toBe(
			"content",
		);
	},
	check: (_, trace, expected) =>
		differs("stages", LAW, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "generic job created",
			law: LAW,
			history: { fixed: "all" },
			corrupt: (trace) => trace.map((e) => ({ ...e, value: { jobs: 1 } })),
		},
	],
});
it("replaces a stale configuration and coalesces cache repair while running", async () => {
	await db.delete(mediaProcessingStates);
	await queueThumbnailGeneration(source, id, 256);
	const claim = await states.claim(["thumbnail"]);
	if (!claim) throw new Error("Missing thumbnail");
	await queueThumbnailGeneration(source, id, 512);
	expect((await states.list(id))[0].claimToken).toBe(claim.claimToken);
	config.storage.thumbnailQuality++;
	await mediaTasks.run(claim);
	const rows = await states.list(id);
	expect(rows).toHaveLength(1);
	expect(rows[0].status).toBe("pending");
	expect(rows[0].requestedRevision).not.toBe(claim.requestedRevision);
});
it("rolls back every stage for a mismatched source", async () => {
	await db.delete(mediaProcessingStates);
	await expect(
		requestMediaProcessing(crypto.randomUUID(), id),
	).rejects.toThrow();
	expect(await states.list(id)).toEqual([]);
});

it("drains all four stages in the worker pools with no legacy dispatch", async () => {
	await db.delete(mediaProcessingStates);
	config.jobs.enableAutoCcipExtraction = true;
	config.jobs.enableAutoTagging = true;
	await requestMediaProcessing(source, id);
	const process = vi.fn();
	const worker = new JobWorker(
		JobRepository,
		process,
		async () => {},
		mediaTasks,
	);
	worker.start();
	try {
		await vi.waitFor(
			async () => {
				expect(
					(await states.list(id)).filter((row) => row.status === "ready"),
				).toHaveLength(4);
			},
			{ timeout: 6000 },
		);
		expect(process).not.toHaveBeenCalled();
	} finally {
		worker.stop();
	}
}, 10000);

it("keeps EmbeddingGemma separate and shares the caller transaction", async () => {
	await db.delete(mediaProcessingStates);
	config.jobs.enableAutoEmbeddingExtraction = true;
	try {
		await expect(
			db.transaction(async (tx) => {
				await requestMediaProcessing(source, id, {}, tx);
				expect((await tx.select().from(jobs)).map((row) => row.type)).toEqual([
					"extract_embedding_vector",
				]);
				throw new Error("rollback admission");
			}),
		).rejects.toThrow("rollback admission");
		expect(await db.select().from(jobs)).toEqual([]);
		expect(await states.list(id)).toEqual([]);
	} finally {
		config.jobs.enableAutoEmbeddingExtraction = false;
	}
});

import { processMediaTicket as runTicket } from "@solid-imager/backend/jobs/media-tickets";
import { processJob } from "@solid-imager/backend/services/job-dispatch-service";
function processMediaTicket(job: Job, output: JobOutput) {
	return processJob(job, undefined, output).then((result) => {
		expect(result).toBeUndefined();
		return !!output.media;
	});
}
import {
	backfillMediaPage,
	listProcessing,
	processingSummary,
	retryProcessing,
} from "@solid-imager/backend/services/media-state-service";
import {
	mediaTask,
	requestCcip,
	ensureMediaOutput,
} from "@solid-imager/backend/jobs/media-tasks";
import { shouldRetryJob } from "@solid-imager/backend/jobs/job-retry";
import { JobOutputError } from "@solid-imager/db";

const TICKET = "media-ticket-publication";
oracleProperty({
	id: TICKET,
	law: {
		statement:
			"Only the live batch member publishes output. Cancelling or superseding it cannot activate a detached retry.",
		authority: "#620",
		limits: "Real PGlite claims with deterministic tagging.",
	},
	owns: ["packages/backend/src/jobs/media-tickets.ts"],
	histories: {
		arbitrary: fc.constantFrom("publish", "cancel", "replace", "contended"),
		fixedSeeds: [620],
		runs: 4,
		fixed: [
			{ name: "cancel", history: "cancel" },
			{ name: "publish", history: "publish" },
			{ name: "contended", history: "contended" },
			{ name: "replace", history: "replace" },
		],
	},
	model: (action) => ({
		status:
			action === "publish" || action === "contended"
				? "ready"
				: action === "cancel"
					? "failed"
					: "pending",
		published: action === "publish" || action === "contended",
	}),
	driver: async (action, observe) => {
		await db.delete(jobs);
		await db.delete(mediaProcessingStates);
		await db.update(medias).set({ description: null }).where(eq(medias.id, id));
		const parent = await JobRepository.create({
			type: "bulk_tagging_parent",
			status: "in_progress",
			mediaSourceId: source,
			payload: { total: 1, processed: 0, failed: 0 },
		});
		await JobRepository.create({
			type: "auto_tagging",
			mediaSourceId: source,
			parentId: parent.id,
			payload: { mediaId: id, force: true },
		});
		await migrateSavedBatches(db);
		const [job] = await JobRepository.claimPending(1);
		const output: JobOutput = {};
		if (action === "contended") {
			await states.request(id, mediaTask("tagging", config));
			const first = await states.claim(["tagging"]);
			if (!first) throw new Error("Expected a standalone claim");
			const spy = vi.spyOn(states, "claimTicket");
			try {
				const processing = processMediaTicket(job, output);
				await vi.waitFor(() => expect(spy).toHaveBeenCalled());
				expect(await spy.mock.results[0].value).toBeNull();
				expect(await states.fail(first, "interrupted", false)).toBe(true);
				expect(await processing).toBe(true);
			} finally {
				spy.mockRestore();
			}
		} else expect(await processMediaTicket(job, output)).toBe(true);
		expect(await states.claim(["tagging"])).toBeNull();
		if (action === "cancel") await JobRepository.requestCancellation(job.id);
		if (action === "replace") {
			const [row] = await states.list(id);
			await states.request(id, { ...row.input.task, schemaVersion: 2 });
		}
		const finish = () =>
			JobRepository.finishAttempt(
				job.id,
				job.attemptCount ?? 1,
				action === "cancel"
					? { status: "failed", error: "late failure" }
					: { status: "completed", result: null },
				job.claimToken,
				output,
			);
		if (action === "replace") {
			await expect(finish()).rejects.toBeInstanceOf(JobOutputError);
			await JobRepository.finishAttempt(
				job.id,
				job.attemptCount ?? 1,
				{ status: "failed", error: "changed" },
				job.claimToken,
				{ media: output.media },
			);
		} else await finish();
		const [row] = await states.list(id);
		if (action === "cancel") expect(row.lastError).toBe("Cancelled");
		expect(lastSkip).toBe(true);
		observe("ticket", {
			status: row.status,
			published:
				(await db.select().from(medias).where(eq(medias.id, id)))[0]
					.description === "tagged",
		});
		await db.delete(jobs);
	},
	check: (action, trace, expected) =>
		differs(action, TICKET, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "cancelled output",
			law: TICKET,
			history: { fixed: "cancel" },
			corrupt: (trace) =>
				trace.map((e) => ({ ...e, value: { published: true } })),
		},
	],
});

it("inventories old outputs without scheduling them, and redacts inputs", async () => {
	await db.delete(mediaProcessingStates);
	await db
		.insert(mediaGenerationInfo)
		.values({ mediaId: id, prompt: "original" })
		.onConflictDoNothing();
	await backfillMediaPage([id], () => true);
	const first = await listProcessing({ offset: 0, status: "unverified" });
	expect(first.items.map((item) => item.kind)).toContain("metadata");
	expect(JSON.stringify(first)).not.toContain(dir);
	expect(await states.claim(["metadata", "thumbnail"])).toBeNull();
	const item = first.items[0];
	const before = await processingSummary();
	expect(before.media.unverified).toBe(first.items.length);
	expect(await retryProcessing(item)).toBe(true);
	expect((await processingSummary()).media.unverified).toBe(
		before.media.unverified - 1,
	);
	expect(await retryProcessing(item)).toBe(false);
	await backfillMediaPage([id], () => true);
	expect(
		(await listProcessing({ offset: 0, status: "pending" })).items,
	).toHaveLength(1);
});
it("coalesces manual CCIP requests and supports a forced rerun", async () => {
	await db.delete(mediaProcessingStates);
	await requestCcip(source, id.toUpperCase(), false);
	const claim = await states.claim(["ccip"]);
	if (!claim) throw new Error("Missing CCIP");
	await requestCcip(source, id, true);
	await mediaTasks.run(claim);
	expect((await states.list(id))[0].status).toBe("ready");
	await requestCcip(source, id, true);
	expect((await states.list(id))[0].status).toBe("pending");
	expect(await db.select().from(jobs)).toEqual([]);
});

it("shares the AI pool between legacy tickets and independent claims", async () => {
	await db.delete(jobs);
	await db.delete(mediaProcessingStates);
	config.jobs.enableAutoCcipExtraction = true;
	await requestCcip(source, id, false);
	await JobRepository.create({
		type: "auto_tagging",
		mediaSourceId: source,
		payload: { mediaId: id },
	});
	const limited = () =>
		JobRepository.claimPending(1, {
			poolLimit: 1,
			includeTypes: ["auto_tagging"],
		});
	const current = await states.claim(["ccip"], 1);
	if (!current) throw new Error("Missing claim");
	expect(await limited()).toEqual([]);
	await states.fail(current, "test", false);
	const [job] = await limited();
	await requestCcip(source, id, false);
	expect(await states.claim(["ccip"], 1)).toBeNull();
	await JobRepository.finishAttempt(
		job.id,
		job.attemptCount ?? 1,
		{ status: "cancelled" },
		job.claimToken,
	);
	expect(await states.claim(["ccip"], 1)).not.toBeNull();
	await db.delete(jobs);
});

const INGESTION = "ticket-ingestion-recovery";
oracleProperty({
	id: INGESTION,
	law: {
		statement:
			"Unreadable metadata can be repaired separately. Superseded thumbnail settings retry inside the ticket before any output commits.",
		authority: "#966",
		limits:
			"PGlite tickets with deterministic metadata and thumbnail processors.",
	},
	owns: ["packages/backend/src/jobs/media-tickets.ts"],
	histories: {
		arbitrary: fc.record({ unreadable: fc.boolean(), change: fc.boolean() }),
		fixedSeeds: [966],
		runs: 4,
		fixed: [
			{ name: "metadata", history: { unreadable: true, change: false } },
			{ name: "config", history: { unreadable: false, change: true } },
			{ name: "both", history: { unreadable: true, change: true } },
		],
	},
	model: ({ unreadable, change }) => ({
		retries: Number(change),
		metadata: unreadable ? "failed" : "ready",
		thumbnail: "ready",
		tagging: 1,
	}),
	driver: async ({ unreadable, change }, observe) => {
		await db.delete(jobs);
		await db.delete(mediaProcessingStates);
		const quality = config.storage.thumbnailQuality;
		const tagging = config.jobs.enableAutoTagging;
		metadataError = unreadable;
		config.jobs.enableAutoTagging = true;
		try {
			await JobRepository.create({
				type: "processMedia",
				mediaSourceId: source,
				payload: { mediaId: id, sourcePath: dir },
			});
			for (let i = 0; i <= Number(change); i++) {
				const [job] = await JobRepository.claimPending(1, {
					includeTypes: ["processMedia"],
				});
				const output: JobOutput = {};
				try {
					await processMediaTicket(job, output);
					const finish = () =>
						JobRepository.finishAttempt(
							job.id,
							job.attemptCount ?? 1,
							{ status: "completed", result: null },
							job.claimToken,
							output,
						);
					if (change && i === 0) {
						config.storage.thumbnailQuality = quality === 90 ? 80 : 90;
						const failure = await finish().catch((error: unknown) => error);
						if (!(failure instanceof JobOutputError))
							throw new Error("Expected a rolled-back output");
						expect(
							await JobRepository.finishAttempt(
								job.id,
								job.attemptCount ?? 1,
								{
									status: "failed",
									error: "settings",
									retryable: shouldRetryJob(job, failure.cause),
								},
								job.claimToken,
								{ media: output.media },
							),
						).toBe("pending");
						expect((await states.list(id)).map((row) => row.status)).toEqual([
							"pending",
							"pending",
						]);
						expect(await states.claim(["metadata", "thumbnail"])).toBeNull();
						await db
							.update(jobs)
							.set({ availableAt: new Date(0) })
							.where(eq(jobs.id, job.id));
						continue;
					}
					expect(await finish()).toBe("completed");
					const [metadata, thumbnail] = await states.list(id);
					if (unreadable)
						expect(metadata).toMatchObject({
							ticketId: null,
							lastError: "Cannot read",
						});
					expect(thumbnail.input.task).toMatchObject({
						quality: config.storage.thumbnailQuality,
					});
					observe("ingested", {
						retries: job.retryCount,
						metadata: metadata.status,
						thumbnail: thumbnail.status,
						tagging: (
							await db.select().from(jobs).where(eq(jobs.type, "auto_tagging"))
						).length,
					});
				} finally {
					await output.media?.cleanup();
				}
			}
		} finally {
			metadataError = false;
			config.storage.thumbnailQuality = quality;
			config.jobs.enableAutoTagging = tagging;
			await db.delete(jobs);
			await db.delete(mediaProcessingStates);
		}
	},
	check: (_, trace, expected) =>
		differs("ingested", INGESTION, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "thumbnail blocked by metadata",
			law: INGESTION,
			history: { fixed: "metadata" },
			corrupt: (trace) =>
				trace.map((e) => ({ ...e, value: { thumbnail: "failed" } })),
		},
	],
});

it.each([
	["image", "none"],
	["image", "render"],
	["image", "publish"],
	["audio", "render"],
	["audio", "publish"],
] as const)(
	"publishes %s import metadata and applicable AI stages with thumbnail failure=%s",
	async (mediaType, failure) => {
		const failThumbnail = failure !== "none";
		thumbnailError = failure === "render";
		await db.delete(jobs);
		await db.delete(mediaProcessingStates);
		config.jobs.enableAutoCcipExtraction = true;
		config.jobs.enableAutoTagging = true;
		const root = await JobRepository.create({
			type: "import_batch_parent",
			mediaSourceId: source,
			status: "in_progress",
			payload: { total: 1, processed: 0, failed: 0 },
		});
		const target = await JobRepository.create({
			type: "import_batch_target",
			mediaSourceId: source,
			status: "in_progress",
			parentId: root.id,
			payload: { label: "fixture" },
		});
		const work = await JobRepository.create({
			type: "processMedia",
			mediaSourceId: source,
			parentId: target.id,
			status: "in_progress",
			attemptCount: 1,
			payload: {
				mediaId: id,
				sourcePath: dir,
				importBatchId: root.id,
				importTargetId: target.id,
			},
		});
		const output: JobOutput = {};
		try {
			await db.update(medias).set({ mediaType }).where(eq(medias.id, id));
			expect(await processMediaTicket(work, output)).toBe(true);
			if (failure === "publish")
				vi.spyOn(fs, "link").mockRejectedValueOnce(
					Object.assign(new Error("EACCES"), { syscall: "link" }),
				);
			expect(
				await JobRepository.finishAttempt(
					work.id,
					1,
					{ status: "completed", result: null },
					work.claimToken,
					output,
				),
			).toBe("completed");
			expect((await states.list(id)).map((row) => row.status)).toEqual([
				"ready",
				failThumbnail ? "failed" : "ready",
			]);
			if (failThumbnail)
				expect((await states.list(id))[1].lastError).toBe("EACCES");
			const children = await db
				.select()
				.from(jobs)
				.where(eq(jobs.parentId, target.id));
			if (mediaType === "audio") {
				expect(children.map((row) => row.type)).toEqual(["processMedia"]);
				expect((await JobRepository.findById(target.id))?.status).toBe(
					"completed",
				);
				return;
			}
			expect(children.map((row) => row.type).sort()).toEqual([
				"auto_tagging",
				"extract_ccip_vector",
				"processMedia",
			]);
			for (const type of ["auto_tagging", "extract_ccip_vector"]) {
				const [child] = await JobRepository.claimPending(1, {
					includeTypes: [type],
				});
				const result: JobOutput = {};
				expect(await processMediaTicket(child, result)).toBe(true);
				expect(
					await JobRepository.finishAttempt(
						child.id,
						1,
						{ status: "completed", result: null },
						child.claimToken,
						result,
					),
				).toBe("completed");
			}
			expect(
				(await states.list(id)).filter((row) => row.status === "ready"),
			).toHaveLength(failThumbnail ? 3 : 4);
			expect(lastForce).toBe(false);
			expect(lastSkip).toBe(false);
			expect((await JobRepository.findById(target.id))?.status).toBe(
				"completed",
			);
		} finally {
			thumbnailError = false;
			await db
				.update(medias)
				.set({ mediaType: "image" })
				.where(eq(medias.id, id));
			vi.restoreAllMocks();
			await output.media?.cleanup();
			await db.delete(jobs);
		}
	},
);

it("rolls back metadata while the sibling thumbnail is busy and reacquires both on retry", async () => {
	await db.delete(jobs);
	await db.delete(mediaProcessingStates);
	await states.request(id, mediaTask("thumbnail", config));
	const standalone = await states.claim(["thumbnail"]);
	if (!standalone) throw new Error("Expected a thumbnail claim");
	await JobRepository.create({
		type: "processMedia",
		mediaSourceId: source,
		payload: { mediaId: id, sourcePath: dir },
	});
	const [job] = await JobRepository.claimPending(1);
	const output: JobOutput = {};
	const spy = vi.spyOn(states, "claimTicket");
	const controller = new AbortController();
	const processing = runTicket(
		job,
		output,
		{
			targets: [
				{ mediaId: id, kind: "metadata" },
				{ mediaId: id, kind: "thumbnail" },
			],
			force: true,
			ingestion: { skipMetadataExtraction: false },
		},
		controller.signal,
	);
	try {
		await vi.waitFor(() => expect(spy).toHaveBeenCalled());
		expect(await states.list(id)).toMatchObject([
			{
				claimToken: standalone.claimToken,
				input: { task: { kind: "thumbnail" } },
			},
		]);
		expect(await states.fail(standalone, "released", false)).toBe(true);
		await processing;
		const acquired = await states.list(id);
		expect(acquired).toHaveLength(2);
		for (const state of acquired) expect(state.claimToken).toBe(job.claimToken);
	} finally {
		controller.abort();
		await processing.catch(() => {});
		spy.mockRestore();
		await output.media?.cleanup();
		await db.delete(jobs);
		await db.delete(mediaProcessingStates);
	}
});

it("restores the previous pair after interrupted publication and ignores a newer replacement", async () => {
	const { stageThumbnails, recoverThumbnailPublication } =
		await import("@solid-imager/backend/jobs/thumbnails");
	await db.delete(mediaProcessingStates);
	await requestMediaProcessing(source, id, { thumbnailOnly: true });
	const claim = await states.claim(["thumbnail"]);
	if (!claim) throw new Error("Missing thumbnail");
	const big = getThumbnailPath(source, id, 512),
		small = getThumbnailPath(source, id, 256);
	await fs.mkdir(path.dirname(small), { recursive: true });
	await fs.writeFile(big, "old-large");
	await fs.writeFile(small, "old-small");
	await fs.utimes(big, 100, 100);
	const root = path.dirname(big);
	for (const replaced of [false, true]) {
		for (let attempt = 0; attempt < 2; attempt++) {
			const staged = await stageThumbnails(
				path.join(dir, "input"),
				source,
				id,
				claim.claimToken,
			);
			await expect(
				states.complete(claim, async (tx) => {
					await staged.publish(requireJobTransaction(tx));
					throw new Error("Simulate crash before commit");
				}),
			).rejects.toThrow("Simulate crash before commit");
		}
		if (replaced) {
			await fs.writeFile(big + ".tmp", "newer");
			await fs.rename(big + ".tmp", big);
		}
		const journal = (await fs.readdir(root)).find((name) =>
			name.includes(claim.claimToken),
		);
		if (!journal) throw new Error("No recovery journal");
		await recoverThumbnailPublication(root, journal, true);
		expect(await fs.readFile(big, "utf8")).toBe(
			replaced ? "newer" : "old-large",
		);
		if (!replaced) expect((await fs.stat(big)).mtimeMs).toBe(100000);
		expect(await fs.readFile(small, "utf8")).toBe("old-small");
	}
});

it("keeps an attached retry off the standalone queue and preserves its DB deadline", async () => {
	await db.delete(mediaProcessingStates);
	await db.delete(jobs);
	await JobRepository.create({
		type: "extract_ccip_vector",
		mediaSourceId: source,
		payload: { mediaId: id },
	});
	const [ticket] = await JobRepository.claimPending(1);
	const result: JobOutput = {};
	await processMediaTicket(ticket, result);
	expect(
		await JobRepository.finishAttempt(
			ticket.id,
			ticket.attemptCount ?? 1,
			{ status: "failed", error: "transient", retryable: true },
			ticket.claimToken,
			result,
		),
	).toBe("pending");
	const [state] = await states.list(id);
	expect(state.status).toBe("pending");
	expect(state.availableAt).toEqual(
		(await JobRepository.findById(ticket.id))?.availableAt,
	);
	await db.update(mediaProcessingStates).set({ availableAt: new Date(0) });
	expect(await states.claim(["ccip"])).toBeNull();
	await JobRepository.requestCancellation(ticket.id);
	expect((await states.list(id))[0]).toMatchObject({
		status: "failed",
		lastError: "Cancelled",
	});
	await states.recoverExpired(20);
	expect((await states.list(id))[0].status).toBe("failed");
	await db.delete(jobs);
});

it("only publishes the successful CCIP members of a partially failed batch", async () => {
	await db.delete(mediaProcessingStates);
	await db.delete(jobs);
	await db.delete(ccipEmbeddings);
	const parent = await JobRepository.create({
		type: "batch_ccip_parent",
		mediaSourceId: source,
		status: "in_progress",
		payload: { total: 2, processed: 0, failed: 0 },
	});
	await JobRepository.create({
		type: "extract_ccip_vector",
		parentId: parent.id,
		mediaSourceId: source,
		payload: { mediaIds: [id, crypto.randomUUID()], force: true },
	});
	await migrateSavedBatches(db);
	const children = await JobRepository.claimPending(2);
	expect(children).toHaveLength(2);
	for (const child of children) {
		const result: JobOutput = {};
		let success = true;
		try {
			await processMediaTicket(child, result);
		} catch {
			success = false;
		}
		await JobRepository.finishAttempt(
			child.id,
			child.attemptCount ?? 1,
			success
				? { status: "completed", result: null }
				: { status: "failed", error: "one missing" },
			child.claimToken,
			result,
		);
	}
	expect((await states.list(id))[0].status).toBe("ready");
	expect(await db.select().from(ccipEmbeddings)).toHaveLength(1);
	expect((await JobRepository.findById(parent.id))?.payload).toMatchObject({
		processed: 1,
		failed: 1,
	});
	await db.delete(jobs);
});

it("keeps old metadata after a read error and allows explicit same-revision recovery", async () => {
	await db.delete(mediaProcessingStates);
	await ensureMediaOutput(source, id, "metadata");
	metadataError = true;
	try {
		await expect(ensureMediaOutput(source, id, "metadata")).rejects.toThrow();
		expect((await db.select().from(mediaGenerationInfo))[0].prompt).toBe(
			"test",
		);
		expect((await states.list(id))[0].status).toBe("failed");
	} finally {
		metadataError = false;
	}
	await expect(
		ensureMediaOutput(source, id, "metadata", false),
	).rejects.toThrow();
	await ensureMediaOutput(source, id, "metadata");
	expect((await states.list(id))[0].status).toBe("ready");
});

it("repairs only missing thumbnails, even after a terminal failure", async () => {
	await db.delete(mediaProcessingStates);
	config.jobs.enableAutoCcipExtraction = true;
	config.jobs.enableAutoTagging = true;
	const repair = () =>
		requestMediaProcessing(source, id, {
			refresh: true,
			skipMetadataExtraction: true,
			repairOnly: true,
		});
	await repair();
	const current = await states.claim(["thumbnail"]);
	if (!current) throw new Error("Expected thumbnail");
	await states.fail(current, "EACCES", false);
	await repair();
	expect(await states.list(id)).toMatchObject([
		{ status: "pending", input: { task: { kind: "thumbnail" } } },
	]);
});

it("recomputes removed AI tags within a fresh claim", async () => {
	await db.delete(mediaProcessingStates);
	await ensureMediaOutput(source, id, "tagging");
	await db.update(medias).set({ description: null }).where(eq(medias.id, id));
	await ensureMediaOutput(source, id, "tagging");
	expect(
		(await db.select().from(medias).where(eq(medias.id, id)))[0].description,
	).toBe("tagged");
});

it.each([true, false])(
	"rejects A-B-A inference settings changes for ticket=%s",
	async (ticket) => {
		await db.delete(jobs);
		await db.delete(mediaProcessingStates);
		await db.update(medias).set({ description: null }).where(eq(medias.id, id));
		switchEndpoint = true;
		try {
			if (ticket) {
				await JobRepository.create({
					type: "auto_tagging",
					mediaSourceId: source,
					payload: { mediaId: id, force: true },
				});
				const [job] = await JobRepository.claimPending(1);
				const output: JobOutput = {};
				await expect(processMediaTicket(job, output)).rejects.toThrow(
					"configuration changed",
				);
				await JobRepository.finishAttempt(
					job.id,
					1,
					{ status: "failed", error: "changed" },
					job.claimToken,
					output,
				);
			} else {
				await states.request(id, mediaTask("tagging", config));
				const claim = await states.claim(["tagging"]);
				if (!claim) throw new Error("Expected tagging");
				await mediaTasks.run(claim);
			}
			expect((await states.list(id))[0].status).not.toBe("ready");
			expect(
				(await db.select().from(medias).where(eq(medias.id, id)))[0]
					.description,
			).toBeNull();
		} finally {
			switchEndpoint = false;
			await db.delete(jobs);
		}
	},
);

it("renders an inference frame while an unrelated repair holds the background slot", async () => {
	await db.delete(mediaProcessingStates);
	const other = crypto.randomUUID();
	await db.insert(medias).values({
		id: other,
		mediaSourceId: source,
		fileName: "busy",
		filePath: "busy",
		mediaType: "video",
		width: 1,
		height: 1,
	});
	try {
		await requestMediaProcessing(source, other, { thumbnailOnly: true });
		const busy = await states.claim(["thumbnail"], 1, other);
		if (!busy) throw new Error("Expected background repair");
		await ensureMediaOutput(source, id, "thumbnail");
		expect((await states.list(id))[0].status).toBe("ready");
		expect((await states.list(other))[0].claimToken).toBe(busy.claimToken);
	} finally {
		await db.delete(medias).where(eq(medias.id, other));
	}
});

const INTERRUPTED = "interrupted-ingestion-ticket";
oracleProperty({
	id: INTERRUPTED,
	law: {
		statement:
			"Reclaiming an interrupted import resets its attached stages with the ticket, rejects stale output and admits inference once.",
		authority: "#771",
		limits:
			"PGlite with deterministic processors. Drop the prepared output before finishAttempt and expire either the job alone or both leases.",
	},
	owns: [
		"packages/backend/src/jobs/media-tickets.ts#processMediaTicket",
		"packages/backend/src/jobs/job-worker.ts#JobWorker.recoverStaleJobs",
	],
	histories: {
		arbitrary: fc.record({ cancel: fc.boolean(), expireBoth: fc.boolean() }),
		fixedSeeds: [771],
		runs: 4,
		fixed: [
			{ name: "both leases", history: { cancel: false, expireBoth: true } },
			{ name: "ticket first", history: { cancel: false, expireBoth: false } },
			{ name: "cancel", history: { cancel: true, expireBoth: false } },
		],
	},
	model: ({ cancel }) =>
		cancel ? ["failed", "failed", 0] : ["ready", "ready", 1],
	driver: async ({ cancel, expireBoth }, observe) => {
		await db.delete(jobs);
		await db.delete(mediaProcessingStates);
		await db.delete(mediaGenerationInfo);
		const original = config.jobs.enableAutoTagging;
		config.jobs.enableAutoTagging = true;
		const work: JobOutput = {},
			retry: JobOutput = {};
		const claim = async () =>
			(
				await JobRepository.claimPending(1, { includeTypes: ["processMedia"] })
			)[0];
		const finish = (job: Job, output: JobOutput) =>
			JobRepository.finishAttempt(
				job.id,
				job.attemptCount ?? 1,
				{ status: "completed", result: null },
				job.claimToken,
				output,
			);
		try {
			await JobRepository.create({
				type: "processMedia",
				mediaSourceId: source,
				payload: { mediaId: id, sourcePath: dir },
			});
			const old = await claim();
			expect(await processMediaTicket(old, work)).toBe(true);
			if (cancel) await JobRepository.requestCancellation(old.id);
			await db
				.update(jobs)
				.set({ leaseExpiresAt: new Date(0) })
				.where(eq(jobs.id, old.id));
			if (expireBoth)
				await db
					.update(mediaProcessingStates)
					.set({ leaseExpiresAt: new Date(0) });
			if (expireBoth) expect(await states.recoverExpired(100)).toBe(0);
			for (let passIndex = 0; passIndex < 2; passIndex++) {
				await JobRepository.requeueStaleInProgress();
				await states.recoverExpired(100);
			}
			const recovered = await states.list(id);
			expect(recovered).toHaveLength(2);
			for (const state of recovered)
				expect(state).toMatchObject({
					ticketId: old.id,
					status: cancel ? "failed" : "pending",
					claimToken: null,
				});
			expect(await states.claim(["metadata", "thumbnail"])).toBeNull();
			expect(await finish(old, work)).toBeNull();
			expect(await db.select().from(mediaGenerationInfo)).toHaveLength(0);
			if (!cancel) {
				const next = await claim();
				expect(next.id).toBe(old.id);
				expect(next.claimToken).not.toBe(old.claimToken);
				expect(await processMediaTicket(next, retry)).toBe(true);
				expect(await finish(next, retry)).toBe("completed");
				expect(await finish(old, work)).toBeNull();
				expect(await db.select().from(mediaGenerationInfo)).toHaveLength(1);
				expect(await fs.readFile(getThumbnailPath(source, id), "utf8")).toBe(
					"content",
				);
			}
			const [metadata, thumbnail] = await states.list(id);
			observe("resume", [
				metadata.status,
				thumbnail.status,
				(await db.select().from(jobs).where(eq(jobs.type, "auto_tagging")))
					.length,
			]);
		} finally {
			config.jobs.enableAutoTagging = original;
			await work.media?.cleanup();
			await retry.media?.cleanup();
		}
	},
	check: (_, trace, expected) =>
		differs("resume", INTERRUPTED, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "missing inference",
			law: INTERRUPTED,
			history: { fixed: "both leases" },
			corrupt: (trace) =>
				trace.map((entry) => ({ ...entry, value: ["ready", "ready", 0] })),
		},
	],
});
