import { executeAiGroup } from "@solid-imager/backend/jobs/ai-batch";
import type { AppConfig } from "@solid-imager/core/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
	JobAttemptOutcome,
	RunServices,
	Job,
} from "@solid-imager/core/jobs";
import { JobWorker } from "@solid-imager/backend/jobs/job-worker";
import { RealtimeEventBus } from "@solid-imager/backend/events/realtime-event-bus";
import { logger } from "@solid-imager/backend/logger";

const { mockCleanupExpired, mockCleanupOrphaned } = vi.hoisted(() => ({
	mockCleanupExpired: vi.fn().mockResolvedValue(undefined),
	mockCleanupOrphaned: vi
		.fn()
		.mockResolvedValue({ removedFiles: 0, removedBytes: 0 }),
}));

// Mock logger to avoid noise
vi.mock("@solid-imager/backend/logger", () => ({
	logger: {
		info: vi.fn(),
		debug: vi.fn(),
		error: vi.fn(),
		warn: vi.fn(),
		fatal: vi.fn(),
		trace: vi.fn(),
	},
	updateLogLevel: vi.fn(),
}));

vi.mock("@solid-imager/backend/services/job-transfer-storage", () => ({
	cleanupExpiredJobTransferFiles: mockCleanupExpired,
	cleanupOrphanedJobTransferFiles: mockCleanupOrphaned,
	removeJobTransferFile: vi.fn(),
}));

describe("JobWorker", () => {
	let jobRepo: RunServices;
	let processor: (job: Job) => Promise<void>;
	let worker: JobWorker;

	const TimerDelay = 100;
	const TotalExpectedCalls = 3; // AI + 2 Normal

	beforeEach(() => {
		vi.useFakeTimers();
		mockCleanupExpired.mockReset().mockResolvedValue(undefined);
		mockCleanupOrphaned
			.mockReset()
			.mockResolvedValue({ removedFiles: 0, removedBytes: 0 });

		// Mock Repository
		jobRepo = {
			create: vi.fn(),
			enqueueMany: vi.fn(),
			createBatch: vi.fn(),
			finishAttempt: vi.fn().mockResolvedValue("completed"),
			finishBatch: vi.fn().mockResolvedValue("completed"),
			createIfUnique: vi.fn(),
			findById: vi.fn(),
			findPending: vi.fn().mockResolvedValue([]),
			peekPendingTypes: vi.fn().mockResolvedValue(null),
			claimPending: vi.fn().mockResolvedValue([]),
			renewLease: vi.fn().mockResolvedValue(true),
			requeueStaleInProgress: vi.fn().mockResolvedValue(0),
			retryFailedBatch: vi.fn(),
			requestCancellation: vi.fn().mockResolvedValue(undefined),
			isCancellationRequested: vi.fn().mockResolvedValue(false),
			setArtifact: vi.fn().mockResolvedValue(undefined),
			update: vi.fn(),
			incrementProgress: vi.fn(),
			setBatchTotal: vi.fn(),
			recordBatchChildOutcome: vi.fn(),
			incrementFailedCount: vi.fn(),
		};

		processor = vi.fn().mockResolvedValue(undefined);

		worker = new JobWorker(jobRepo, processor);
	});

	afterEach(() => {
		worker.stop();
		vi.useRealTimers();
	});

	it("commits AI results in groups but settles a failed member independently", async () => {
		const jobs = Array.from(
			{ length: 5 },
			(_, index) =>
				({
					id: String(index),
					type: "auto_tagging",
					parentId: "parent",
					payload: { mediaId: String(index) },
					claimToken: "slot",
					attemptCount: 1,
				}) as Job,
		);
		const finish = vi.fn().mockResolvedValue(true);
		jobRepo.finishAiBatch = finish;
		const prepare = vi.fn(async (job: Job): Promise<JobAttemptOutcome> =>
			job.id === "2"
				? { status: "failed", error: "broken" }
				: { status: "completed", result: {} },
		);
		const commit = vi.fn();
		const notify = vi.fn();
		await executeAiGroup(jobs, jobRepo, { prepare, commit, notify }, 100);
		expect(
			finish.mock.calls.map(([items]) =>
				items.map(({ job }: { job: Job }) => job.id),
			),
		).toEqual([
			["0", "1"],
			["3", "4"],
		]);
		expect(commit).toHaveBeenCalledExactlyOnceWith(
			jobs[2],
			{ status: "failed", error: "broken" },
			{},
		);
		expect(notify.mock.calls.map((args) => args[2])).toEqual([
			false,
			true,
			false,
			true,
		]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("reuses prepared results after rollback, never replaying an uncertain commit", async () => {
		const jobs = ["a", "b"].map(
			(id) =>
				({ id, type: "extract_embedding_vector", claimToken: "slot" }) as Job,
		);
		const prepare = vi.fn(async (): Promise<JobAttemptOutcome> => ({
			status: "completed",
			result: {},
		}));
		const commit = vi.fn();
		const notify = vi.fn();
		const finish = vi
			.fn()
			.mockResolvedValueOnce(false)
			.mockRejectedValueOnce(new Error("unknown commit"));
		jobRepo.finishAiBatch = finish;
		await executeAiGroup(jobs, jobRepo, { prepare, commit, notify }, 100);
		expect(prepare).toHaveBeenCalledTimes(2);
		expect(commit).toHaveBeenCalledTimes(2);
		await expect(
			executeAiGroup(jobs, jobRepo, { prepare, commit, notify }, 100),
		).rejects.toThrow("unknown commit");
		expect(commit).toHaveBeenCalledTimes(2);
		expect(notify).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("aborts cooperative work on a rejected heartbeat and never publishes a stale finish", async () => {
		const publish = vi.spyOn(RealtimeEventBus, "publishJob");
		vi.mocked(jobRepo.renewLease).mockResolvedValue(false);
		vi.mocked(jobRepo.finishAttempt).mockResolvedValue(null);
		const job = {
			id: "lost",
			type: "processMedia",
			attemptCount: 1,
			claimToken: "11111111-1111-4111-8111-111111111111",
		} as Job;
		const abort = vi.fn();
		worker = new JobWorker(
			jobRepo,
			async (attempt, signal) =>
				new Promise<void>((resolve) => {
					signal?.addEventListener(
						"abort",
						() => {
							abort();
							resolve();
						},
						{ once: true },
					);
				}),
		);
		try {
			const running = worker["processJob"](job);
			await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
			expect(jobRepo.renewLease).toHaveBeenCalledExactlyOnceWith(
				job.id,
				1,
				job.claimToken,
			);
			expect(abort).toHaveBeenCalledOnce();
			await running;
			expect(publish).not.toHaveBeenCalled();
		} finally {
			publish.mockRestore();
		}
	});

	it.each(["completed", "failed"] as const)(
		"publishes cancelled when storage resolves a %s attempt to cancellation",
		async (proposed) => {
			const publish = vi.spyOn(RealtimeEventBus, "publishJob");
			vi.mocked(jobRepo.finishAttempt).mockResolvedValue("cancelled");
			const job = { id: "race", type: "processMedia", attemptCount: 3 } as Job;
			processor =
				proposed === "failed"
					? vi.fn().mockRejectedValue(new Error("processor failure"))
					: vi.fn().mockResolvedValue({ ok: true });
			worker = new JobWorker(jobRepo, processor);
			await (worker as any).processJob(job);
			expect(jobRepo.finishAttempt).toHaveBeenCalledWith(
				"race",
				3,
				expect.objectContaining({ status: proposed }),
				undefined,
				undefined,
			);
			expect(publish).toHaveBeenCalledWith(
				"job-cancelled",
				expect.objectContaining({ jobId: "race" }),
			);
			expect(publish).not.toHaveBeenCalledWith(
				"job-completed",
				expect.anything(),
			);
			expect(publish).not.toHaveBeenCalledWith("job-failed", expect.anything());
			publish.mockRestore();
		},
	);

	it.each(["completed", "failed", "cancelled"] as const)(
		"identifies internal import %s events and publishes parent progress",
		async (status) => {
			const batchId = "00000000-0000-4000-8000-000000000001";
			const targetId = "00000000-0000-4000-8000-000000000002";
			const publish = vi.spyOn(RealtimeEventBus, "publishJob");
			vi.mocked(jobRepo.finishAttempt).mockResolvedValue(status);
			vi.mocked(jobRepo.findById).mockResolvedValue({
				id: batchId,
				status: "in_progress",
				payload: { total: 10, processed: 2, failed: 1 },
			} as Job);
			await (worker as any).processJob({
				id: "import-child",
				type: "processMedia",
				attemptCount: 1,
				parentId: targetId,
				payload: { importBatchId: batchId, importTargetId: targetId },
			} as Job);
			expect(publish).toHaveBeenCalledWith(
				`job-${status}`,
				expect.objectContaining({
					jobId: "import-child",
					importBatchId: batchId,
				}),
			);
			expect(publish).toHaveBeenCalledWith(
				"job-progress",
				expect.objectContaining({
					jobId: batchId,
					total: 10,
					processed: 2,
					failed: 1,
				}),
			);
			publish.mockRestore();
		},
	);

	it("does not rewrite a committed outcome when notification fails", async () => {
		const publish = vi
			.spyOn(RealtimeEventBus, "publishJob")
			.mockImplementation(() => {
				throw new Error("offline subscriber");
			});
		await (worker as any).processJob({
			id: "notification",
			type: "processMedia",
			attemptCount: 1,
		} as Job);
		expect(jobRepo.finishAttempt).toHaveBeenCalledOnce();
		expect(jobRepo.finishAttempt).toHaveBeenCalledWith(
			"notification",
			1,
			expect.objectContaining({ status: "completed" }),
			undefined,
			undefined,
		);
		publish.mockRestore();
	});

	it("drains in-flight claims and recovery before closing without polling again", async () => {
		const claim = Promise.withResolvers<Job[]>();
		const recovery = Promise.withResolvers<number>();
		const job = Promise.withResolvers<void>();
		vi.mocked(jobRepo.requeueStaleInProgress).mockReturnValueOnce(
			recovery.promise,
		);
		vi.mocked(jobRepo.peekPendingTypes).mockResolvedValue([
			"generate_thumbnail",
			"source_export",
		]);
		vi.mocked(jobRepo.claimPending).mockReturnValueOnce(claim.promise);
		vi.mocked(processor).mockReturnValueOnce(job.promise);
		worker.start();
		await vi.advanceTimersByTimeAsync(1);
		expect(jobRepo.claimPending).toHaveBeenCalledOnce();
		const closed = vi.fn();
		const closing = worker.close().then(closed);
		claim.resolve([{ id: "claimed", type: "generate_thumbnail" } as Job]);
		await vi.advanceTimersByTimeAsync(1);
		expect(processor).toHaveBeenCalledOnce();
		expect(closed).not.toHaveBeenCalled();
		job.resolve();
		await vi.advanceTimersByTimeAsync(1);
		expect(jobRepo.finishAttempt).toHaveBeenCalledOnce();
		expect(closed).not.toHaveBeenCalled();
		recovery.resolve(0);
		await closing;
		await vi.advanceTimersByTimeAsync(300_000);
		expect(jobRepo.claimPending).toHaveBeenCalledOnce();
		expect(jobRepo.requeueStaleInProgress).toHaveBeenCalledOnce();
	});

	it("skips empty pools and discovers new work on a later poll", async () => {
		vi.mocked(jobRepo.peekPendingTypes)
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce(["processMedia"]);
		worker.start();
		await vi.advanceTimersByTimeAsync(TimerDelay);
		expect(jobRepo.peekPendingTypes).toHaveBeenCalledOnce();
		expect(jobRepo.claimPending).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1000);
		expect(jobRepo.claimPending).toHaveBeenCalledOnce();
		expect(jobRepo.claimPending).toHaveBeenCalledWith(
			3,
			expect.objectContaining({ excludeTypes: expect.any(Array) }),
		);
	});

	it("coalesces batch and retry notifications without polling on ordinary progress", async () => {
		vi.mocked(jobRepo.peekPendingTypes).mockResolvedValue([]);
		worker.start();
		await vi.advanceTimersByTimeAsync(TimerDelay);
		const progress = { jobId: "batch", processed: 0, total: 3 };
		RealtimeEventBus.publishJob("job-progress", progress);
		await vi.advanceTimersByTimeAsync(TimerDelay);
		expect(jobRepo.peekPendingTypes).toHaveBeenCalledOnce();
		RealtimeEventBus.publishJob("job-progress", { ...progress, created: true });
		RealtimeEventBus.publishJob("job-retried", {
			jobId: "retry",
			message: "Queued",
		});
		await vi.advanceTimersByTimeAsync(TimerDelay);
		expect(jobRepo.peekPendingTypes).toHaveBeenCalledTimes(2);
		worker.stop();
		RealtimeEventBus.publishJob("job-progress", { ...progress, created: true });
		await vi.advanceTimersByTimeAsync(1000);
		expect(jobRepo.peekPendingTypes).toHaveBeenCalledTimes(2);
	});

	it("releases the last AI model even when the pending queue becomes empty", async () => {
		vi.mocked(jobRepo.peekPendingTypes)
			.mockResolvedValueOnce(["extract_ccip_vector"])
			.mockResolvedValue([]);
		vi.mocked(jobRepo.claimPending).mockResolvedValueOnce([
			{ id: "ccip", type: "extract_ccip_vector" } as Job,
		]);
		const offload = vi.fn().mockResolvedValue(undefined);
		worker = new JobWorker(jobRepo, processor, offload);
		worker.start();
		await vi.advanceTimersByTimeAsync(TimerDelay);
		expect(jobRepo.claimPending).toHaveBeenCalledOnce();
		expect(jobRepo.claimPending).toHaveBeenCalledWith(
			1,
			expect.objectContaining({ includeTypes: ["extract_ccip_vector"] }),
		);
		expect(offload).toHaveBeenCalledOnce();
	});

	it.each(["processMedia", "source_export"])(
		"refills the %s pool as soon as a slot is free",
		async (type) => {
			const queue = ["first", "second"].map((id) => ({ id, type }) as Job);
			vi.mocked(jobRepo.peekPendingTypes).mockImplementation(async () =>
				queue.map((job) => job.type),
			);
			vi.mocked(jobRepo.claimPending).mockImplementation(async (limit) =>
				queue.splice(0, limit),
			);
			worker.updateConfig({
				jobs: { concurrency: 1, aiConcurrency: 1, pollIntervalMs: 1000 },
			} as AppConfig);
			worker.start();
			await vi.advanceTimersByTimeAsync(TimerDelay);
			expect(processor).toHaveBeenCalledTimes(2);
			expect(jobRepo.claimPending).toHaveBeenCalledTimes(2);
			expect(jobRepo.claimPending).toHaveBeenCalledWith(
				1,
				type === "source_export"
					? { includeTypes: [type], poolLimit: 1 }
					: expect.objectContaining({ excludeTypes: expect.any(Array) }),
			);
		},
	);

	it("refills two nearby media completions together without waiting for the slow sibling", async () => {
		const pending = Array.from({ length: 3 }, () =>
			Promise.withResolvers<void>(),
		);
		const jobs = pending.map(
			(_, index) => ({ id: String(index), type: "processMedia" }) as Job,
		);
		vi.mocked(jobRepo.peekPendingTypes).mockResolvedValue(["processMedia"]);
		vi.mocked(jobRepo.claimPending).mockResolvedValueOnce(jobs);
		worker = new JobWorker(jobRepo, (job) => pending[Number(job.id)].promise);
		worker.start();
		await vi.advanceTimersByTimeAsync(10);
		pending[0].resolve();
		await vi.advanceTimersByTimeAsync(2);
		pending[1].resolve();
		await vi.advanceTimersByTimeAsync(2);
		expect(jobRepo.claimPending).toHaveBeenCalledOnce();
		await vi.advanceTimersByTimeAsync(3);
		expect(jobRepo.claimPending).toHaveBeenCalledTimes(2);
		expect(jobRepo.claimPending).toHaveBeenLastCalledWith(
			2,
			expect.objectContaining({ poolLimit: 3 }),
		);
		pending[2].resolve();
		await vi.advanceTimersByTimeAsync(1);
		expect(jobRepo.claimPending).toHaveBeenLastCalledWith(
			3,
			expect.objectContaining({ poolLimit: 3 }),
		);
	});

	it("should respect global concurrency limit for normal jobs", async () => {
		processor = vi.fn(() => new Promise<void>(() => {}));
		worker = new JobWorker(jobRepo, processor);
		// Setup config: concurrency 2, aiConcurrency 1
		worker.updateConfig({
			jobs: { concurrency: 2, aiConcurrency: 1, pollIntervalMs: 1000 },
		} as AppConfig);

		// Mock 5 pending normal jobs
		const normalJobs = Array.from(
			{ length: 5 },
			(_, i) =>
				({
					id: `job-${i}`,
					type: "normal_job",
					status: "pending",
				}) as Job,
		);

		// Mock claimPending to return jobs
		// When excluding AI types, return normal jobs
		(jobRepo.claimPending as any).mockImplementation(
			(limit: number, options: any) => {
				if (options?.includeTypes?.includes("generate_thumbnail")) {
					return Promise.resolve([]);
				}
				if (options?.excludeTypes) {
					return Promise.resolve(normalJobs.slice(0, limit));
				}
				return Promise.resolve([]);
			},
		);

		worker.start();
		await vi.advanceTimersByTimeAsync(TimerDelay);

		// Should fetch 2 normal jobs
		expect(jobRepo.claimPending).toHaveBeenCalledWith(
			2,
			expect.objectContaining({
				excludeTypes: [
					"auto_tagging",
					"region_tagging",
					"region_detection",
					"extract_embedding_vector",
					"extract_embedding_batch",
					"extract_ccip_vector",
					"generate_thumbnail",
					"source_export",
				],
			}),
		);
		expect(processor).toHaveBeenCalledTimes(2);
	});

	it("should respect aiConcurrency limit for AI jobs", async () => {
		// Setup config: concurrency 3, aiConcurrency 1
		worker.updateConfig({
			jobs: { concurrency: 3, aiConcurrency: 1, pollIntervalMs: 1000 },
		} as AppConfig);

		processor = vi.fn(() => new Promise<void>(() => {}));
		worker = new JobWorker(jobRepo, processor);
		// Mock 3 pending AI jobs
		const aiJobs = Array.from(
			{ length: 3 },
			(_, i) =>
				({
					id: `ai-job-${i}`,
					type: "auto_tagging",
					status: "pending",
				}) as Job,
		);

		// Mock claimPending
		(jobRepo.claimPending as any).mockImplementation(
			(limit: number, options: any) => {
				if (options?.includeTypes?.includes("generate_thumbnail")) {
					return Promise.resolve([]);
				}
				if (options?.includeTypes?.includes("source_export")) {
					return Promise.resolve([]);
				}
				if (options?.includeTypes) {
					return Promise.resolve(aiJobs.slice(0, limit));
				}
				return Promise.resolve([]);
			},
		);

		worker.start();
		await vi.advanceTimersByTimeAsync(TimerDelay);

		// Should fetch 1 AI job
		expect(jobRepo.claimPending).toHaveBeenCalledWith(
			1,
			expect.objectContaining({
				includeTypes: ["auto_tagging", "region_tagging", "region_detection"],
			}),
		);
		expect(processor).toHaveBeenCalledTimes(1);
		expect(processor).toHaveBeenCalledWith(
			expect.objectContaining({ id: "ai-job-0" }),
			expect.any(AbortSignal),
			expect.any(Object),
		);
	});

	it.each([25, 5])(
		"admits a late single after 16 images with up to %i images per group",
		async (groupSize) => {
			const order: string[] = [];
			const backlog = Array.from(
				{ length: 25 },
				(_, index) =>
					({
						id: String(index).padStart(2, "0"),
						type: "auto_tagging",
						parentId: "parent",
						claimToken: "slot",
					}) as Job,
			);
			const expected = backlog.map((job) => job.id);
			const single = { id: "late-single", type: "auto_tagging" } as Job;
			let singlePending = false;
			jobRepo.finishAiBatch = vi.fn().mockResolvedValue(true);
			vi.mocked(jobRepo.claimPending).mockImplementation(
				async (limit, opts) => {
					if (!opts?.includeTypes?.includes(single.type)) return [];
					if (opts.standaloneOnly) {
						if (!singlePending) return [];
						singlePending = false;
						return [single];
					}
					const count = opts.groupAi
						? Math.min(groupSize, opts.maxAiClaimItems ?? 25)
						: limit;
					return backlog.splice(0, count);
				},
			);
			worker = new JobWorker(jobRepo, async (job) => {
				order.push(job.id);
				// This request missed the snapshot cutoff of the first claim.
				if (order.length === 1) singlePending = true;
			});
			worker.start();
			await vi.advanceTimersByTimeAsync(TimerDelay);
			expect(order.indexOf(single.id)).toBe(16);
			expect(order.filter((id) => id !== single.id)).toEqual(expected);
			expect(jobRepo.finishAiBatch).toHaveBeenCalled();
		},
	);

	it("admits a late single in the current stage and releases each model, including the last", async () => {
		const order: string[] = [];
		const backlog = Array.from(
			{ length: 20 },
			(_, i) =>
				({
					id: String(i),
					type: "auto_tagging",
					parentId: "target",
					createdAt: new Date(0),
				}) as Job,
		);
		backlog.push({
			id: "embedding",
			type: "extract_embedding_vector",
			parentId: "target",
			createdAt: new Date(0),
		} as Job);
		vi.mocked(jobRepo.claimPending).mockImplementation(async (limit, opts) => {
			const available = backlog
				.filter(
					(job) =>
						opts?.includeTypes?.includes(job.type) &&
						(!opts.standaloneOnly || !job.parentId) &&
						(!opts.createdBefore || job.createdAt <= opts.createdBefore),
				)
				.slice(0, limit);
			for (const job of available) backlog.splice(backlog.indexOf(job), 1);
			return available;
		});
		worker = new JobWorker(
			jobRepo,
			async (job) => {
				order.push(job.id);
				if (job.id === "0")
					backlog.push({
						id: "late-single",
						type: "auto_tagging",
						parentId: null,
						createdAt: new Date(Date.now() + 1),
					} as Job);
			},
			async () => {
				order.push("offload");
			},
		);
		worker.start();
		await vi.advanceTimersByTimeAsync(100);
		expect(order.indexOf("late-single")).toBe(16);
		expect(order.slice(-3)).toEqual(["offload", "embedding", "offload"]);
	});
	it("processes a new single download while the next AI stage waits for offload", async () => {
		const tagging = [{ id: "tag", type: "auto_tagging" } as Job];
		const embeddings = [
			{ id: "embed", type: "extract_embedding_vector" } as Job,
		];
		const downloads: Job[] = [];
		vi.mocked(jobRepo.claimPending).mockImplementation(async (limit, opts) => {
			if (opts?.includeTypes?.includes("auto_tagging"))
				return tagging.splice(0, limit);
			if (opts?.includeTypes?.includes("extract_embedding_vector"))
				return embeddings.splice(0, limit);
			return opts?.excludeTypes ? downloads.splice(0, limit) : [];
		});
		const barrier = Promise.withResolvers<void>();
		const offload = vi
			.fn()
			.mockReturnValueOnce(barrier.promise)
			.mockResolvedValue(undefined);
		worker = new JobWorker(jobRepo, processor, offload);
		worker.start();
		await vi.advanceTimersByTimeAsync(100);
		expect(offload).toHaveBeenCalledOnce();
		downloads.push({ id: "single", type: "downloadImage" } as Job);
		await vi.advanceTimersByTimeAsync(1000);
		expect(processor).toHaveBeenCalledWith(
			expect.objectContaining({ id: "single" }),
			expect.any(AbortSignal),
			expect.any(Object),
		);
		expect(embeddings).toHaveLength(1);
		barrier.resolve();
		await vi.advanceTimersByTimeAsync(100);
		expect(embeddings).toHaveLength(0);
	});

	it("backs off failed offloads while general jobs run and resumes AI jobs after recovery", async () => {
		const tagging = [{ id: "tag", type: "auto_tagging" } as Job];
		const embeddings = [
			{ id: "embed", type: "extract_embedding_vector" } as Job,
		];
		const downloads: Job[] = [];
		vi.mocked(jobRepo.claimPending).mockImplementation(async (limit, opts) => {
			if (opts?.includeTypes?.includes("auto_tagging"))
				return tagging.splice(0, limit);
			if (opts?.includeTypes?.includes("extract_embedding_vector"))
				return embeddings.splice(0, limit);
			return opts?.excludeTypes ? downloads.splice(0, limit) : [];
		});
		const error = new Error("ECONNREFUSED");
		const offload = vi
			.fn()
			.mockRejectedValueOnce(error)
			.mockRejectedValueOnce(error)
			.mockResolvedValue(undefined);
		worker = new JobWorker(jobRepo, processor, offload);
		worker.start();
		await vi.advanceTimersByTimeAsync(100);
		expect(offload).toHaveBeenCalledOnce();
		expect(logger.error).toHaveBeenLastCalledWith(
			{ err: error, retryDelayMs: 5_000 },
			"Failed to offload AI job stage",
		);

		downloads.push({ id: "single", type: "downloadImage" } as Job);
		RealtimeEventBus.publishJob("job-progress", {
			jobId: "single",
			created: true,
			processed: 0,
			total: 1,
		});
		await vi.advanceTimersByTimeAsync(4_800);
		expect(downloads).toHaveLength(0);
		expect(embeddings).toHaveLength(1);
		expect(offload).toHaveBeenCalledOnce();

		await vi.advanceTimersByTimeAsync(1_200);
		expect(offload).toHaveBeenCalledTimes(2);
		expect(logger.error).toHaveBeenLastCalledWith(
			{ err: error, retryDelayMs: 10_000 },
			"Failed to offload AI job stage",
		);
		await vi.advanceTimersByTimeAsync(8_800);
		expect(offload).toHaveBeenCalledTimes(2);
		expect(embeddings).toHaveLength(1);

		await vi.advanceTimersByTimeAsync(1_200);
		expect(embeddings).toHaveLength(0);
		expect(offload).toHaveBeenCalledTimes(4);
	});

	it("should run AI and normal jobs concurrently up to their respective limits", async () => {
		processor = vi.fn(() => new Promise<void>(() => {}));
		worker = new JobWorker(jobRepo, processor);
		worker.updateConfig({
			jobs: { concurrency: 2, aiConcurrency: 1, pollIntervalMs: 1000 },
		} as AppConfig);
		const aiJob = {
			id: "ai-1",
			type: "auto_tagging",
			status: "pending",
		} as Job;
		const normalJob1 = {
			id: "normal-1",
			type: "normal",
			status: "pending",
		} as Job;
		const normalJob2 = {
			id: "normal-2",
			type: "normal",
			status: "pending",
		} as Job;

		// Mock claimPending
		(jobRepo.claimPending as any).mockImplementation(
			(limit: number, options: any) => {
				if (options?.includeTypes?.includes("generate_thumbnail")) {
					return Promise.resolve([]);
				}
				if (options?.includeTypes?.includes("source_export")) {
					return Promise.resolve([]);
				}
				if (options?.includeTypes) {
					// AI request
					return Promise.resolve([aiJob].slice(0, limit));
				}
				if (options?.excludeTypes) {
					// Normal request
					return Promise.resolve([normalJob1, normalJob2].slice(0, limit));
				}
				return Promise.resolve([]);
			},
		);

		worker.start();
		await vi.advanceTimersByTimeAsync(TimerDelay);

		// Should fetch 1 AI job and 2 Normal jobs
		expect(jobRepo.claimPending).toHaveBeenCalledWith(
			1,
			expect.objectContaining({
				includeTypes: ["auto_tagging", "region_tagging", "region_detection"],
			}),
		);
		expect(jobRepo.claimPending).toHaveBeenCalledWith(
			2,
			expect.objectContaining({
				excludeTypes: [
					"auto_tagging",
					"region_tagging",
					"region_detection",
					"extract_embedding_vector",
					"extract_embedding_batch",
					"extract_ccip_vector",
					"generate_thumbnail",
					"source_export",
				],
			}),
		);

		expect(processor).toHaveBeenCalledTimes(TotalExpectedCalls);
	});

	it("should use processor return value as the completed job result", async () => {
		worker.updateConfig({
			jobs: { concurrency: 1, aiConcurrency: 1, pollIntervalMs: 1000 },
		} as AppConfig);

		const customJob = {
			id: "custom-1",
			type: "custom",
			status: "pending",
		} as Job;
		vi.mocked(jobRepo.peekPendingTypes)
			.mockResolvedValueOnce([customJob.type])
			.mockResolvedValue([]);

		processor = vi
			.fn()
			.mockResolvedValue({ success: true, parentProcessed: true });
		worker = new JobWorker(jobRepo, processor);
		worker.updateConfig({
			jobs: { concurrency: 1, aiConcurrency: 1, pollIntervalMs: 1000 },
		} as AppConfig);

		(jobRepo.claimPending as any).mockImplementation(
			(limit: number, options: any) => {
				if (options?.includeTypes?.includes("generate_thumbnail")) {
					return Promise.resolve([]);
				}
				if (options?.excludeTypes) {
					return Promise.resolve([customJob].slice(0, limit));
				}
				return Promise.resolve([]);
			},
		);

		worker.start();
		await vi.advanceTimersByTimeAsync(TimerDelay);

		expect(processor).toHaveBeenCalledWith(
			customJob,
			expect.any(AbortSignal),
			expect.any(Object),
		);
		expect(jobRepo.finishAttempt).toHaveBeenCalledWith(
			"custom-1",
			0,
			{
				status: "completed",
				result: { success: true, parentProcessed: true },
			},
			undefined,
			undefined,
		);
	});

	it("processes at most one thumbnail generation job at a time", async () => {
		let resolveThumbnail: () => void = () => {};
		processor = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					resolveThumbnail = resolve;
				}),
		);
		worker = new JobWorker(jobRepo, processor);
		const thumbnailJob = {
			id: "thumbnail-1",
			type: "generate_thumbnail",
			status: "pending",
		} as Job;
		let thumbnailClaimed = false;
		(jobRepo.claimPending as any).mockImplementation(
			(_limit: number, options: any) => {
				if (!options?.includeTypes?.includes("generate_thumbnail")) {
					return Promise.resolve([]);
				}
				if (thumbnailClaimed) {
					return Promise.resolve([]);
				}
				thumbnailClaimed = true;
				return Promise.resolve([thumbnailJob]);
			},
		);

		worker.start();
		await vi.advanceTimersByTimeAsync(TimerDelay);
		await vi.advanceTimersByTimeAsync(1000);

		expect(processor).toHaveBeenCalledTimes(1);
		expect(jobRepo.claimPending).toHaveBeenCalledWith(1, {
			includeTypes: ["generate_thumbnail"],
			poolLimit: 1,
		});
		resolveThumbnail();
		await vi.runOnlyPendingTimersAsync();
	});

	it("wakes the thumbnail pool immediately after a job completes", async () => {
		const thumbnailJobs = [
			{
				id: "thumbnail-1",
				type: "generate_thumbnail",
				status: "pending",
			} as Job,
			{
				id: "thumbnail-2",
				type: "generate_thumbnail",
				status: "pending",
			} as Job,
		];
		(jobRepo.claimPending as any).mockImplementation(
			(_limit: number, options: any) =>
				Promise.resolve(
					options?.includeTypes?.includes("generate_thumbnail")
						? thumbnailJobs.splice(0, 1)
						: [],
				),
		);

		worker.updateConfig({
			jobs: { concurrency: 1, aiConcurrency: 1, pollIntervalMs: 1000 },
		} as AppConfig);
		worker.start();
		await vi.advanceTimersByTimeAsync(TimerDelay);

		expect(processor).toHaveBeenCalledTimes(2);
		expect(processor).toHaveBeenNthCalledWith(
			1,
			expect.objectContaining({ id: "thumbnail-1" }),
			expect.any(AbortSignal),
			expect.any(Object),
		);
		expect(processor).toHaveBeenNthCalledWith(
			2,
			expect.objectContaining({ id: "thumbnail-2" }),
			expect.any(AbortSignal),
			expect.any(Object),
		);
	});

	it("processes at most one source export job at a time", async () => {
		let resolveExport: () => void = () => {};
		processor = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					resolveExport = resolve;
				}),
		);
		worker = new JobWorker(jobRepo, processor);
		const exportJob = {
			id: "export-1",
			type: "source_export",
			status: "pending",
		} as Job;
		(jobRepo.claimPending as any).mockImplementation(
			(limit: number, options: any) =>
				Promise.resolve(
					options?.includeTypes?.includes("source_export")
						? [exportJob].slice(0, limit)
						: [],
				),
		);

		worker.start();
		await vi.advanceTimersByTimeAsync(TimerDelay);
		await vi.advanceTimersByTimeAsync(1000);

		expect(processor).toHaveBeenCalledTimes(1);
		expect(jobRepo.claimPending).toHaveBeenCalledWith(1, {
			includeTypes: ["source_export"],
			poolLimit: 1,
		});

		resolveExport();
		await vi.runOnlyPendingTimersAsync();
	});

	it("still expires transfer files when orphan cleanup fails", async () => {
		mockCleanupOrphaned.mockRejectedValueOnce(new Error("cleanup failed"));

		await (
			worker as unknown as { recoverStaleJobs: () => Promise<void> }
		).recoverStaleJobs();

		expect(mockCleanupExpired).toHaveBeenCalledTimes(1);
	});
});
