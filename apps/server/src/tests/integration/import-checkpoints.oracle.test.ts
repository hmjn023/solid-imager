import { isRecord } from "@solid-imager/core/utils";
import { DrizzleTransactionManager } from "@solid-imager/backend/db/transaction-manager";
import { retireTestJobs } from "@solid-imager/db/testing";
import { reserveImportFiles } from "@solid-imager/backend/services/import-submission";
import { getInputPath } from "@solid-imager/backend/services/job-transfer-storage";
import type { IMediaStorage } from "@solid-imager/core/ports";
import { RealtimeEventBus } from "@solid-imager/backend/events/realtime-event-bus";
import { trackPublishedLink } from "@solid-imager/backend/storage/publication";
import { sql, eq } from "drizzle-orm";
import { readImportBatch } from "@solid-imager/core/jobs";
import { withClaimWrite } from "@solid-imager/backend/jobs/claim-guard";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createMediaService } from "@solid-imager/application/media";
import { requireJobTransaction, createRepositories } from "@solid-imager/db";
import { activeRuns as jobs } from "@solid-imager/db";
import { mediaSources } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import { beforeAll, afterAll, expect, vi } from "vitest";
import { db } from "@solid-imager/backend/db";
import { getExecutor } from "@solid-imager/backend/db/executor";
import { processDownloadJob } from "@solid-imager/backend/jobs/download-jobs";
import {
	replayImportSubmission,
	submitBatchUpload,
} from "@solid-imager/backend/services/import-submission-retry";

vi.mock("@solid-imager/backend/storage/server-media-storage", () => ({
	ServerMediaStorage: {
		getFileMetadata: async () => ({
			width: 1,
			height: 1,
			size: 4,
			createdAt: new Date(),
			modifiedAt: new Date(),
		}),
	},
}));
const { upload, register } = vi.hoisted(() => ({
	upload: vi.fn(),
	register: vi.fn(),
}));
vi.mock("@solid-imager/backend/services/media-service", () => ({
	MediaService: { uploadMedia: upload },
}));
vi.mock("@solid-imager/backend/services/media-processing-service", () => ({
	MediaProcessingService: { registerAndProcess: register },
}));
const repos = createRepositories(getExecutor, console);
const mediaSourceId = crypto.randomUUID();
let dir: string;
beforeAll(async () => {
	await retireTestJobs(db);
	dir = await fs.mkdtemp(path.join(tmpdir(), "si-checkpoint-"));
	await db.insert(mediaSources).values({
		id: mediaSourceId,
		name: "test",
		type: "local",
		connectionInfo: { path: dir },
	});
});
afterAll(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});
async function work(type: string, payload: object) {
	const root = await repos.job.create({
		type: "import_batch_parent",
		mediaSourceId,
		status: "in_progress",
		payload: { total: 1, processed: 0, failed: 0 },
	});
	const target = await repos.job.create({
		type: "import_batch_target",
		parentId: root.id,
		mediaSourceId,
		status: "in_progress",
		payload: { label: "test" },
	});
	return repos.job.create({
		type,
		mediaSourceId,
		parentId: target.id,
		status: "in_progress",
		attemptCount: 1,
		payload: { ...payload, importBatchId: root.id, importTargetId: target.id },
	});
}
async function collision(count: number) {
	const base = crypto.randomUUID();
	const staged = path.join(dir, "." + base);
	const target = path.join(dir, base + ".mp4");
	await fs.writeFile(staged, "mine");
	for (let i = 0; i < count; i++)
		await fs.writeFile(
			path.join(dir, base + (i ? "_(" + i + ")" : "") + ".mp4"),
			"other",
		);
	const job = await work("downloadImage", {
		targetUrl: "https://x.com/user/status/123",
		downloadOutputs: [
			{ filePath: staged, targetPath: target, metadata: { title: "clip" } },
		],
	});
	const unlink = fs.unlink.bind(fs);
	const interrupt = vi
		.spyOn(fs, "unlink")
		.mockImplementationOnce(async (file) => {
			await unlink(file);
			throw new Error("exit after unlink");
		});
	try {
		await expect(processDownloadJob(job, {})).rejects.toThrow(
			"exit after unlink",
		);
	} finally {
		interrupt.mockRestore();
	}
	register.mockReset().mockResolvedValue({ id: crypto.randomUUID() });
	const current = await repos.job.findById(job.id);
	if (!current) throw new Error("lost job");
	await processDownloadJob(current, {});
	return [
		await fs.readFile(path.join(dir, register.mock.calls[0][1]), "utf8"),
		await fs.readFile(target, "utf8"),
	];
}
async function replay(autoIncrement: boolean, failQueue: boolean) {
	const job = await work("import_upload", {
		uploadInput: {
			name: "clip.txt",
			mime: "text/plain",
			attempt: 1,
			expiresAt: Date.now() + 60000,
			options: { autoIncrement, overwrite: false },
		},
	});
	const info = {
		filePath: "clip_(1).txt",
		fileName: "clip_(1).txt",
		size: 2,
		createdAt: new Date(),
		modifiedAt: new Date(),
		width: 1,
		height: 1,
	};
	const saveFile = vi.fn<IMediaStorage["saveFile"]>(async (...args) => {
		expect(getExecutor()).toBe(db);
		expect(await repos.job.renewLease(job.id, 1, job.claimToken)).toBe(true);
		const publish = args[2].publish;
		if (!publish) throw new Error("missing publication guard");
		await publish(info, async () => {
			expect(getExecutor()).not.toBe(db);
		});
		return info;
	});
	const upsert = vi.fn().mockResolvedValue({ id: crypto.randomUUID() });
	const createIfUnique = vi.fn().mockResolvedValue(null);
	(failQueue ? createIfUnique : upsert).mockRejectedValueOnce(
		new Error("registration interrupted"),
	);
	const service = createMediaService({
		transactionManager: DrizzleTransactionManager,
		sourceRepository: repos.source,
		mediaRepository: { upsert },
		jobRepository: { ...repos.job, createIfUnique },
		storage: { saveFile, getFileMetadata: async () => info },
	} as any);
	upload.mockImplementation(service.uploadMedia.bind(service));
	vi.stubGlobal("Bun", {
		file: () => Object.assign(new Blob(["ok"]), { exists: async () => true }),
	});
	try {
		await expect(replayImportSubmission(job, {})).rejects.toThrow(
			"registration interrupted",
		);
		const current = await repos.job.findById(job.id);
		if (!current) throw new Error("lost job");
		await replayImportSubmission(current, {});
		return [saveFile.mock.calls.length, upsert.mock.calls.length];
	} finally {
		vi.unstubAllGlobals();
	}
}
const law = "publication-checkpoint-survives-rollback";
oracleProperty({
	id: law,
	law: {
		statement:
			"Retries register the selected file without replacing a collision or saving a second upload.",
		authority: "#956",
		limits:
			"Real PGlite transactions and download files; simulated upload storage and interrupted registration.",
	},
	owns: [
		"packages/backend/src/jobs/download-jobs.ts#processDownloadJob",
		"packages/backend/src/services/import-submission-retry.ts#replayImportSubmission",
	],
	histories: {
		arbitrary: fc.record({
			count: fc.integer({ min: 1, max: 4 }),
			increment: fc.boolean(),
			queue: fc.boolean(),
		}),
		runs: 5,
		fixedSeeds: [619],
		fixed: [
			{
				name: "collision and failed registration",
				history: { count: 1, increment: true, queue: false },
			},
			{
				name: "failed enqueue",
				history: { count: 2, increment: false, queue: true },
			},
		],
	},
	model: () => [
		["mine", "other"],
		[1, 2],
	],
	driver: async (h, observe) => {
		await db.delete(jobs);
		observe("resume", [
			await collision(h.count),
			await replay(h.increment, h.queue),
		]);
	},
	check: (_history, trace, expected) =>
		differs("resume", law, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "lost checkpoint",
			law,
			history: { fixed: "failed enqueue" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: [
						["other", "other"],
						[2, 2],
					],
				})),
		},
	],
});

const lockLaw = "batch-admission-lock-before-child-publication";
oracleProperty({
	id: lockLaw,
	law: {
		statement:
			"Each import producer holds its batch shared lock when entering the write callback and releases it on commit.",
		authority: "#956",
		limits:
			"pg_locks on one PGlite connection. The PostgreSQL rehearsal races a separate cancelling session.",
	},
	owns: ["packages/backend/src/jobs/claim-guard.ts#withClaimWrite"],
	histories: {
		arbitrary: fc.constantFrom(
			"processMedia",
			"downloadImage",
			"import_register",
			"import_upload",
		),
		runs: 4,
		fixedSeeds: [619],
		fixed: [
			{ name: "finisher", history: "processMedia" },
			{ name: "upload", history: "import_upload" },
		],
	},
	model: () => [true, false],
	driver: async (type, observe) => {
		await db.delete(jobs);
		const job = await work(type, {});
		const batch = readImportBatch(job);
		if (!batch) throw new Error("missing batch");
		const inspect = async (tx: ReturnType<typeof getExecutor>) => {
			const [row] = await tx
				.select({
					held: sql<boolean>`exists(select 1 from pg_locks
 where locktype='advisory' and mode='ShareLock' and granted and pid=pg_backend_pid()
 and (classid::bigint << 32 | objid::bigint)=hashtextextended(${batch.importBatchId}::text,0))`,
				})
				.from(jobs)
				.where(eq(jobs.id, job.id));
			return row.held;
		};
		let held = false;
		if (type === "processMedia")
			await repos.job.finishAttempt(
				job.id,
				1,
				{ status: "completed", result: null },
				job.claimToken,
				{
					write: async (tx) => {
						held = await inspect(requireJobTransaction(tx));
					},
				},
			);
		else held = await withClaimWrite(job, () => inspect(getExecutor()));
		observe("lock", [held, await inspect(getExecutor())]);
	},
	check: (_history, trace, expected) =>
		differs("lock", lockLaw, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "missing shared lock",
			law: lockLaw,
			history: { fixed: "finisher" },
			corrupt: (trace) =>
				trace.map((entry) => ({ ...entry, value: [false, false] })),
		},
	],
});

const PUBLICATION = "claim-publication-and-notification";
oracleProperty({
	id: PUBLICATION,
	law: {
		statement:
			"Notify only after commit and remove only the rejected owner's link.",
		authority: "#956",
		limits:
			"PGlite and local hard links, with lease expiry injected at the final claim check.",
	},
	owns: [
		"packages/backend/src/jobs/claim-guard.ts#withClaimWrite",
		"packages/backend/src/storage/publication.ts#trackPublishedLink",
	],
	histories: {
		arbitrary: fc.record({ reject: fc.boolean(), replace: fc.boolean() }),
		runs: 4,
		fixedSeeds: [619],
		fixed: [
			{ name: "lost", history: { reject: true, replace: false } },
			{ name: "replaced", history: { reject: true, replace: true } },
			{ name: "success", history: { reject: false, replace: false } },
		],
	},
	model: ({ reject, replace }) => [
		0,
		reject ? 0 : 1,
		replace ? "other" : reject ? null : "own",
	],
	driver: async ({ reject, replace }, observe) => {
		const job = await work("downloadImage", {});
		let calls = 0;
		let before = -1;
		const src = path.join(dir, crypto.randomUUID());
		const dst = src + ".link";
		await fs.writeFile(src, "own");
		const unsubscribe = RealtimeEventBus.subscribeToSource(
			mediaSourceId,
			() => {
				calls++;
			},
		);
		try {
			await withClaimWrite(job, async () => {
				await fs.link(src, dst);
				trackPublishedLink(src, dst);
				RealtimeEventBus.publishSource(mediaSourceId, "media-added", {
					mediaId: crypto.randomUUID(),
					filePath: "test",
				});
				before = calls;
				if (replace) {
					await fs.unlink(dst);
					await fs.writeFile(dst, "other");
				}
				if (reject)
					await getExecutor()
						.update(jobs)
						.set({ leaseExpiresAt: new Date(0) })
						.where(eq(jobs.id, job.id));
			});
		} catch (error) {
			if (
				!reject ||
				!(error instanceof Error) ||
				error.message !== "Job claim lost"
			)
				throw error;
		} finally {
			unsubscribe();
		}
		observe("result", [
			before,
			calls,
			await fs.readFile(dst, "utf8").catch((error: NodeJS.ErrnoException) => {
				if (error.code !== "ENOENT") throw error;
				return null;
			}),
		]);
	},
	check: (history, trace, expected) =>
		differs(
			history.reject ? "rollback" : "commit",
			PUBLICATION,
			trace[0]?.value,
			expected,
		) ?? pass,
	calibrations: [
		{
			name: "premature notification",
			law: PUBLICATION,
			history: { fixed: "lost" },
			corrupt: (trace) =>
				trace.map((entry) => ({ ...entry, value: [1, 1, null] })),
		},
	],
});

const FIRST_UPLOAD = "initial-upload-claim-before-overwrite";
oracleProperty({
	id: FIRST_UPLOAD,
	law: {
		statement:
			"Initial upload may replace the original and register only while the reservation is live.",
		authority: "#957",
		limits:
			"Real local rename and PGlite reservation, metadata extraction and registration are simulated.",
	},
	owns: [
		"packages/backend/src/services/import-submission-retry.ts#submitBatchUpload",
	],
	histories: {
		arbitrary: fc.constantFrom("cancel", "expire", "valid"),
		runs: 3,
		fixedSeeds: [619],
		fixed: [
			{ name: "cancelled", history: "cancel" },
			{ name: "expired", history: "expire" },
			{ name: "valid", history: "valid" },
		],
	},
	model: (state) => (state === "valid" ? ["new", 1, true] : ["old", 0, false]),
	driver: async (state, observe) => {
		const { ServerMediaStorage: storage } = await vi.importActual<
			typeof import("@solid-imager/backend/storage/server-media-storage")
		>("@solid-imager/backend/storage/server-media-storage");
		const name = crypto.randomUUID() + ".txt";
		const target = path.join(dir, name);
		await fs.writeFile(target, "old");
		const {
			reservations: [id],
		} = await reserveImportFiles(mediaSourceId, [name], "import_upload");
		const upsert = vi.fn(async () => {
			expect(getExecutor()).not.toBe(db);
			return { id: crypto.randomUUID() };
		});
		const service = createMediaService({
			transactionManager: DrizzleTransactionManager,
			sourceRepository: repos.source,
			mediaRepository: { upsert },
			jobRepository: { ...repos.job, createIfUnique: async () => null },
			storage,
		} as any);
		upload.mockImplementation(service.uploadMedia.bind(service));
		vi.stubGlobal("Bun", {
			write: (file: string, bytes: ArrayBuffer) =>
				fs.writeFile(file, new Uint8Array(bytes)),
		});
		const metadata = vi
			.spyOn(storage, "getFileMetadata")
			.mockImplementation(async () => {
				expect(getExecutor()).toBe(db);
				if (state !== "valid")
					await db
						.update(jobs)
						.set(
							state === "cancel"
								? { cancelRequestedAt: new Date() }
								: { leaseExpiresAt: new Date(0) },
						)
						.where(eq(jobs.id, id));
				return {
					width: 1,
					height: 1,
					size: 3,
					createdAt: new Date(),
					modifiedAt: new Date(),
				};
			});
		try {
			const attempt = submitBatchUpload(
				mediaSourceId,
				id,
				new File(["new"], name),
				{ overwrite: true },
			);
			if (state === "valid") await attempt;
			else await expect(attempt).rejects.toThrow("Job claim lost");
			expect(metadata).toHaveBeenCalledOnce();
			const row = await repos.job.findById(id);
			observe("published", [
				await fs.readFile(target, "utf8"),
				upsert.mock.calls.length,
				!!row?.payload &&
					typeof row.payload === "object" &&
					"savedUploadPath" in row.payload,
			]);
		} finally {
			metadata.mockRestore();
			vi.unstubAllGlobals();
			await fs.rm(getInputPath(id + "-1", "upload"), { force: true });
		}
	},
	check: (state, trace, model) =>
		differs(state, FIRST_UPLOAD, trace[0]?.value, model) ?? pass,
	calibrations: [
		{
			name: "stale overwrite",
			law: FIRST_UPLOAD,
			history: { fixed: "expired" },
			corrupt: (trace) =>
				trace.map((entry) => ({ ...entry, value: ["new", 0, false] })),
		},
	],
});

import { JobWorker } from "@solid-imager/backend/jobs/job-worker";
import { runImportSubmission } from "@solid-imager/backend/services/import-submission";
const handoff = "missing-upload-input-handoff";
oracleProperty({
	id: handoff,
	law: {
		statement:
			"A missing upload releases its lease without completing the target. Only a new submission can resume the same reservation.",
		authority: "Import progress and durable retry",
		limits: "PGlite with simulated missing files and browser submissions.",
	},
	owns: [
		"packages/backend/src/services/import-submission.ts#runImportSubmission",
		"packages/db/src/repositories/run-completion.ts#finishAttempt",
	],
	histories: {
		arbitrary: fc.boolean(),
		runs: 3,
		fixedSeeds: [621],
		fixed: [
			{ name: "resubmit", history: true },
			{ name: "cancel", history: false },
		],
	},
	model: (resume) => [
		"pending",
		null,
		0,
		resume ? "completed" : "cancelled",
		resume ? 1 : 0,
	],
	driver: async (resume, observe) => {
		const job = await work("import_upload", {
			retrySubmission: true,
			uploadInput: {
				name: "missing.png",
				mime: "image/png",
				attempt: 1,
				expiresAt: Date.now() + 60000,
				options: { autoIncrement: true, overwrite: false },
			},
		});
		const batch = readImportBatch(job);
		if (!batch) throw new Error("Missing batch");
		vi.stubGlobal("Bun", { file: () => ({ exists: async () => false }) });
		try {
			await new JobWorker(repos.job, (job, _signal, output) =>
				replayImportSubmission(job, output),
			)["processJob"](job);
		} finally {
			vi.unstubAllGlobals();
		}
		const waiting = await repos.job.findById(job.id);
		const root = await repos.job.findById(batch.importBatchId);
		let calls = 0;
		if (resume)
			await runImportSubmission(
				mediaSourceId,
				job.id,
				"import_upload",
				async () => {
					calls++;
					return { success: true };
				},
			);
		else await repos.job.requestCancellation(batch.importBatchId);
		observe("handoff", [
			waiting?.status,
			waiting?.claimToken,
			isRecord(root?.payload) ? root.payload.processed : null,
			(await repos.job.findById(job.id))?.status,
			calls,
		]);
	},
	check: (_history, trace, model) =>
		differs("handoff", handoff, trace[0]?.value, model) ?? pass,
	calibrations: [
		{
			name: "premature completion",
			law: handoff,
			history: { fixed: "resubmit" },
			corrupt: (trace) =>
				trace.map((t) => ({
					...t,
					value: ["completed", null, 1, "completed", 1],
				})),
		},
	],
});
