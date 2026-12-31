import { defaultAppConfig } from "@solid-imager/core/config";
vi.mock("@solid-imager/backend/jobs/thumbnails", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@solid-imager/backend/jobs/thumbnails")
	>()),
	stageThumbnails: async () => ({
		publish: async () => {},
		cleanup: async () => {},
	}),
}));
vi.mock(
	"@solid-imager/backend/events/state-notifications",
	async (importOriginal) => ({
		...(await importOriginal<
			typeof import("@solid-imager/backend/events/state-notifications")
		>()),
		notifySource: () => notify(),
	}),
);
import { queueEmbeddingBatch } from "@solid-imager/backend/jobs/embedding-jobs";
import { imageEmbeddings } from "@solid-imager/db/schema";

import { retireTestJobs } from "@solid-imager/db/testing";

import { createRepositories } from "@solid-imager/db";
import { activeRuns as jobs } from "@solid-imager/db";
import {
	medias,
	mediaSources,
	mediaGenerationInfo,
	mediaTags,
} from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import * as fc from "fast-check";
import { beforeAll, expect, it, vi } from "vitest";
import { db } from "@solid-imager/backend/db";
import { getExecutor } from "@solid-imager/backend/db/executor";
import { JobWorker } from "@solid-imager/backend/jobs/job-worker";

import { services } from "@solid-imager/backend/service-registry";
import { processJob } from "@solid-imager/backend/services/job-dispatch-service";

const encodeImage = vi.fn(async () =>
	Array.from({ length: 768 }, (_, i) => Number(i === 0)),
);
const repos = createRepositories(getExecutor, console);
const repo = repos.job;
const mediaSourceId = "10000000-0000-4000-8000-000000000001";
const mediaId = "20000000-0000-4000-8000-000000000001";
const notify = vi.fn();
let tagName = "fixture";
beforeAll(async () => {
	await retireTestJobs(db);
	await db.insert(mediaSources).values({
		id: mediaSourceId,
		type: "local",
		name: "test",
		connectionInfo: { path: "/unused" },
	});
	await db.insert(medias).values({
		id: mediaId,
		mediaSourceId,
		filePath: "a",
		fileName: "a",
		mediaType: "image",
		width: 1,
		height: 1,
	});
	services.registerJobRepository(repo);
	services.registerSourceRepository(repos.source);
	services.registerMediaRepository(repos.media);
	services.registerTagRepository(repos.tag);
	services.registerCharacterRepository(repos.character);
	services.registerIpRepository(repos.ip);
	services.registerAiClient({
		extractImageEmbeddingByPath: encodeImage,
		tagImageByPath: async () => ({
			general: { [tagName]: 0.9 },
			character: {},
			attributes: {},
			ips: [],
			ips_mapping: {},
		}),
	} as any);
	services.registerConfigService({
		getConfig: () => ({
			...defaultAppConfig,
			jobs: {
				...defaultAppConfig.jobs,
				enableAutoTagging: true,
				enableAutoCcipExtraction: true,
				enableAutoEmbeddingExtraction: true,
			},
		}),
	} as any);
	services.registerImageProcessor({
		extractMetadata: async () => ({ prompt: "fixture", tags: [] }),
	} as any);
});
const law = "media-output-and-followups-are-atomic";
const monitor = async () => ({
	tags: (await db.select().from(mediaTags)).length,
	metadata: (await db.select().from(mediaGenerationInfo)).length,
	work: (await repo.findPending(10)).length,
	events: notify.mock.calls.length,
});
const empty = { tags: 0, metadata: 0, work: 0, events: 0 };
oracleProperty({
	id: law,
	law: {
		statement:
			"Stale or rolled-back attempts publish neither tags, metadata nor follow-up work. Only committed media processing emits a thumbnail event.",
		authority: "Media and AI output (#619)",
		limits:
			"PGlite with simulated metadata extraction, thumbnails and inference.",
	},
	owns: [
		"packages/backend/src/jobs/job-execution.ts#JobExecution.finishAttempt",
		"packages/backend/src/jobs/media-tasks.ts#prepare",
	],
	histories: {
		arbitrary: fc.record({
			type: fc.constantFrom("auto_tagging", "processMedia"),
			action: fc.constantFrom("commit", "reclaim", "cancel", "edit", "throw"),
		}),
		runs: 10,
		fixedSeeds: [619],
		fixed: [
			{ name: "media", history: { type: "processMedia", action: "commit" } },
			{ name: "tags", history: { type: "auto_tagging", action: "commit" } },
			{
				name: "undo enqueue",
				history: { type: "processMedia", action: "throw" },
			},
			{
				name: "undo associations",
				history: { type: "auto_tagging", action: "throw" },
			},
			{
				name: "late inference",
				history: { type: "auto_tagging", action: "reclaim" },
			},
			{
				name: "sub-millisecond edit",
				history: { type: "auto_tagging", action: "edit" },
			},
		],
	},
	model: ({ type, action }) => ({
		before: empty,
		after:
			action !== "commit"
				? empty
				: type === "processMedia"
					? { ...empty, metadata: 1, work: 3, events: 1 }
					: { ...empty, tags: 1 },
		status:
			action === "commit"
				? "completed"
				: action === "cancel"
					? "cancelled"
					: action === "reclaim"
						? "in_progress"
						: "failed",
	}),
	driver: async ({ type, action }, observe) => {
		await db.delete(jobs);
		await db.delete(mediaTags);
		await db.delete(mediaGenerationInfo);
		notify.mockClear();
		await repo.create({
			type,
			mediaSourceId,
			payload: { mediaId, force: true, sourcePath: "/unused" },
		});
		const [first] = await repo.claimPending(1);
		let before;
		const worker = new JobWorker(repo, async (job, signal, output) => {
			await processJob(job, signal, output);
			before = await monitor();
			if (action === "cancel") await repo.requestCancellation(job.id);
			if (action === "edit")
				await db
					.update(medias)
					.set({ modifiedAt: sql`modified_at + interval '1 microsecond'` });
			if (action === "reclaim") {
				await db
					.update(jobs)
					.set({ leaseExpiresAt: new Date(0) })
					.where(eq(jobs.id, job.id));
				await repo.requeueStaleInProgress();
				await repo.claimPending(1);
			}
			if (action === "throw" && output) {
				const save = output.write;
				output.write = async (tx, queue) => {
					await save?.(tx, queue);
					throw new Error("injected after output");
				};
			}
		});
		await worker["processJob"](first);
		observe("commit", {
			before,
			after: await monitor(),
			status: (await repo.findById(first.id))?.status,
		});
	},
	check: (_history, trace, expected) =>
		differs("commit", law, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "escaped work",
			law,
			history: { fixed: "undo enqueue" },
			corrupt: (trace) =>
				trace.map((entry) => ({ ...entry, value: { work: 3 } })),
		},
	],
});

it("rejects a stale thumbnail ticket and a cancelled successor before publication", async () => {
	await db.delete(jobs);
	await repo.create({
		type: "generate_thumbnail",
		mediaSourceId,
		payload: { mediaId, size: 512 },
	});
	const [first] = await repo.claimPending(1);
	const publish = vi.fn(async () => {});
	const worker = new JobWorker(repo, async (job, signal, output) => {
		await processJob(job, signal, output);
		const save = output.write;
		output.write = async (tx, queue) => {
			await save?.(tx, queue);
			await publish();
		};
		if (job.attemptCount === 1) {
			await db.update(jobs).set({ leaseExpiresAt: new Date(0) });
			await repo.requeueStaleInProgress();
		} else await repo.requestCancellation(job.id);
	});
	await worker["processJob"](first);
	const [next] = await repo.claimPending(1);
	await worker["processJob"](next);
	expect((await repo.findById(first.id))?.status).toBe("cancelled");
	expect(publish).not.toHaveBeenCalled();
});

it("retains the successor's tags when the original inference returns late", async () => {
	await db.delete(jobs);
	await db.delete(mediaTags);
	await repo.create({
		type: "auto_tagging",
		mediaSourceId,
		payload: { mediaId, force: true },
	});
	const [first] = await repo.claimPending(1);
	const worker = new JobWorker(repo, async (job, signal, output) => {
		await processJob(job, signal, output);
		await db.update(jobs).set({ leaseExpiresAt: new Date(0) });
		await repo.requeueStaleInProgress();
		const [next] = await repo.claimPending(1);
		tagName = "successor";
		await new JobWorker(repo, processJob)["processJob"](next);
	});
	try {
		await worker["processJob"](first);
		expect(await repo.findById(first.id)).toMatchObject({
			attemptCount: 2,
			status: "completed",
		});
		expect(
			(await repos.tag.findByMediaId(mediaId)).map((tag) => tag.name),
		).toEqual(["successor"]);
	} finally {
		tagName = "fixture";
	}
});

// Two independent parent requests arrive before either can publish. An
// unchanged image needs one encoding, unless the follower explicitly forces it.
const reuseLaw = "shared-embedding-result-across-batches";
oracleProperty({
	id: reuseLaw,
	law: {
		statement:
			"Each live batch completes once. An unchanged non-forced follower reuses a committed embedding. A replacement or forced request computes again.",
		authority: "Shared inference for identical inputs and explicit refresh",
		limits:
			"One local image and two fixed batches on PGlite. The encoder is counted, with synthetic vectors.",
	},
	owns: [
		"packages/backend/src/jobs/embedding-jobs.ts#processEmbeddingExtractionJob",
		"packages/backend/src/jobs/job-group.ts#executeJobGroup",
	],
	histories: {
		arbitrary: fc.record({
			force: fc.boolean(),
			replace: fc.boolean(),
			cancel: fc.boolean(),
		}),
		runs: 8,
		fixedSeeds: [621],
		fixed: [
			{
				name: "reuse",
				history: { force: false, replace: false, cancel: false },
			},
			{
				name: "refresh",
				history: { force: true, replace: false, cancel: false },
			},
			{
				name: "changed",
				history: { force: false, replace: true, cancel: false },
			},
			{
				name: "cancel follower",
				history: { force: false, replace: false, cancel: true },
			},
		],
	},
	model: ({ force, replace, cancel }) => ({
		calls: 1 + Number(!cancel && (force || replace)),
		completed: cancel ? 1 : 2,
		cancelled: Number(cancel),
	}),
	driver: async ({ force, replace, cancel }, observe) => {
		await db.delete(jobs);
		await db.delete(imageEmbeddings);
		encodeImage.mockClear();
		const worker = new JobWorker(repo, processJob);
		const first = await queueEmbeddingBatch({ mediaSourceId, force: false });
		const claim = () =>
			repo.claimPending(3, {
				includeTypes: ["extract_embedding_vector"],
				poolLimit: 3,
				groupAi: true,
				preferStandalone: true,
			});
		const [leader] = await claim();
		const second = await queueEmbeddingBatch({ mediaSourceId, force });
		if (cancel) await repo.requestCancellation(second.id);
		await worker["processJob"](leader);
		if (replace)
			await db
				.update(medias)
				.set({ modifiedAt: sql`modified_at+interval '1 second'` })
				.where(eq(medias.id, mediaId));
		for (const item of await claim()) await worker["processJob"](item);
		const statuses = await Promise.all(
			[first, second].map(
				async (batch) => (await repo.findById(batch.id))?.status,
			),
		);
		observe("settled", {
			calls: encodeImage.mock.calls.length,
			completed: statuses.filter((s) => s === "completed").length,
			cancelled: statuses.filter((s) => s === "cancelled").length,
		});
	},
	check: (_, trace, expected) =>
		differs("settled", reuseLaw, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "encoded twice",
			law: reuseLaw,
			history: { fixed: "reuse" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: { calls: 2, completed: 2, cancelled: 0 },
				})),
		},
	],
});
