import "@solid-imager/core/ark-config";
import { groupAiClaims, executeAiGroup } from "./ai-batch";
import { batchParentPayloadSchema } from "@solid-imager/core/tagging";
import { JobOutputError } from "@solid-imager/db";
import { shouldRetryJob } from "./job-retry";
import { notifyBatchState } from "../events/batch-state";
import {
	sourceRestoreJobPayloadSchema,
	workerAiStages,
	readImportBatch,
} from "@solid-imager/core/jobs";
import type { AppConfig } from "@solid-imager/core/config";
import type {
	RunWorker,
	Job,
	JobAttemptOutcome,
	JobOutput,
} from "@solid-imager/core/jobs";
import { RealtimeEventBus } from "../events/realtime-event-bus";
import { logger } from "../logger";
import { type } from "arktype";
import {
	isJobTransferPath,
	cleanupExpiredJobTransferFiles,
	cleanupOrphanedJobTransferFiles,
	removeJobTransferFile,
} from "../services/job-transfer-storage";

type JsonSafeValue =
	| string
	| number
	| boolean
	| null
	| JsonSafeValue[]
	| { [key: string]: JsonSafeValue };

function toJsonSafeValue(value: unknown): JsonSafeValue {
	if (
		value === null ||
		value === undefined ||
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean"
	) {
		return value ?? null;
	}
	if (value instanceof Date) {
		return value.toISOString();
	}
	if (Array.isArray(value)) {
		return value.map(toJsonSafeValue);
	}
	if (typeof value === "object") {
		const result: Record<string, JsonSafeValue> = {};
		for (const [key, val] of Object.entries(value)) {
			result[key] = toJsonSafeValue(val);
		}
		return result;
	}
	return null;
}

const SingleAdmissionInterval = 16;
const JobHeartbeatMs = 5 * 60 * 1000;
const PublicJobFailureMessage = "Job failed";
const INITIAL_OFFLOAD_RETRY_MS = 5_000;
const MAX_OFFLOAD_RETRY_MS = 60_000;

// A poll only needs one cheap read to rule out empty pools. Keep all actual
// claims in the repository so locking, import dependencies and cutoffs apply.
async function prepareClaims(
	repo: RunWorker,
	general: number,
	ai: number,
): Promise<RunWorker["claimPending"]> {
	const types = await repo.peekPendingTypes();
	return async (limit, options) => {
		if (
			types &&
			!types.some(
				(type) =>
					(!options?.includeTypes?.length ||
						options.includeTypes.includes(type)) &&
					!options?.excludeTypes?.includes(type),
			)
		)
			return [];
		const type = options?.includeTypes?.[0];
		const poolLimit =
			type === "source_export" || type === "generate_thumbnail"
				? 1
				: type
					? ai
					: general;
		return repo.claimPending(limit, { ...options, poolLimit });
	};
}

const MEDIA_REFILL_DELAY_MS = 5;

export class JobWorker {
	private refillTimer?: NodeJS.Timeout;
	private isRunning = false;
	private timeoutId: NodeJS.Timeout | null = null;
	private isPolling = false;
	private pollRequested = false;
	private unsubscribeJobs?: () => void;
	private recoverStaleJobsIntervalId: NodeJS.Timeout | null = null;
	private pollIntervalMs = 1000;
	private concurrency = 3;
	private aiConcurrency = 1;
	private activeJobs = 0;
	private activeAiJobs = 0;
	private stageIndex = 0;
	private stageStartedAt?: Date;
	private admittedLateSingle = false;
	private needsOffload = false;
	private stageClaims = 0;
	private mediaStageClaims = 0;
	private preferThumbnailState = false;
	private hasMedia = false;
	private hasRegions = false;
	private preferRegion = true;
	private generalClaims = 0;
	private offloading?: Promise<void>;
	private offloadRetryAt = 0;
	private offloadRetryDelayMs = 0;
	private activeThumbnailJobs = 0;
	private activeExportJobs = 0;

	private readonly jobRepo: RunWorker;
	private readonly processor: (
		job: Job,
		signal?: AbortSignal,
		output?: JobOutput,
	) => Promise<unknown>;

	private readonly aiJobTypes = new Set<string>(workerAiStages.flat());
	private readonly thumbnailJobTypes = new Set(["generate_thumbnail"]);
	private readonly exportJobTypes = new Set(["source_export"]);

	constructor(
		jobRepo: RunWorker,
		processor: (
			job: Job,
			signal?: AbortSignal,
			output?: JobOutput,
		) => Promise<unknown>,
		private readonly offload: () => Promise<void> = async () => {},
		private readonly media?: typeof import("./media-tasks").mediaTasks,
	) {
		this.jobRepo = jobRepo;
		this.processor = processor;
	}

	private readonly pending = new Set<Promise<void>>();

	private track(task: Promise<void>) {
		this.pending.add(task);
		const done = () => this.pending.delete(task);
		void task.then(done, (err) => {
			done();
			logger.error({ err }, "Background worker task failed");
		});
	}

	/** Stop intake synchronously, then wait for claims, their jobs and lease updates. */
	async close() {
		this.stop();
		// A poll already awaiting a claim may still launch a job that owns that claim.
		while (this.pending.size) await Promise.allSettled(this.pending);
		await this.offloading;
	}

	start() {
		if (this.isRunning) {
			return;
		}
		this.isRunning = true;
		logger.info("Job processing worker started");
		this.track(this.recoverStaleJobs());
		this.recoverStaleJobsIntervalId = setInterval(
			() => this.track(this.recoverStaleJobs()),
			5 * 60 * 1000,
		);
		this.track(this.poll());
		// Retry and batch creation events are emitted after commit. Periodic
		// polling still picks up silent inserts and work from other processes.
		this.unsubscribeJobs = RealtimeEventBus.subscribeToJobs((event) => {
			if (
				event.event === "job-retried" ||
				(event.event === "job-progress" && event.data.created)
			)
				this.requestPoll();
		}, Date.now());
	}

	stop() {
		this.isRunning = false;
		this.clearRefill();
		this.unsubscribeJobs?.();
		this.unsubscribeJobs = undefined;
		if (this.timeoutId) {
			clearTimeout(this.timeoutId);
			this.timeoutId = null;
		}
		this.pollRequested = false;
		if (this.recoverStaleJobsIntervalId) {
			clearInterval(this.recoverStaleJobsIntervalId);
			this.recoverStaleJobsIntervalId = null;
		}
		this.releaseIfStopped();
		logger.info("Job processing worker stopped");
	}

	updateConfig(config: AppConfig) {
		const oldConcurrency = this.concurrency;
		const oldAiConcurrency = this.aiConcurrency;
		const oldPollInterval = this.pollIntervalMs;

		this.concurrency = config.jobs.concurrency;
		this.aiConcurrency = config.jobs.aiConcurrency;
		this.pollIntervalMs = config.jobs.pollIntervalMs;

		if (
			(oldConcurrency !== this.concurrency ||
				oldAiConcurrency !== this.aiConcurrency ||
				oldPollInterval !== this.pollIntervalMs) &&
			this.isRunning
		) {
			logger.info(
				{
					concurrency: this.concurrency,
					aiConcurrency: this.aiConcurrency,
					pollIntervalMs: this.pollIntervalMs,
				},
				"JobWorker config updated",
			);
		}
	}

	private async startMedia(
		kind: import("@solid-imager/core/processing").MediaTaskKind,
	) {
		if (!this.media || !this.hasMedia || !this.isRunning) return false;
		const ai = kind === "tagging" || kind === "ccip";
		const claim = await this.media.claim(
			[kind],
			ai ? this.aiConcurrency : kind === "thumbnail" ? 1 : this.concurrency,
		);
		if (!claim) return false;
		if (ai) this.activeAiJobs++;
		if (kind === "thumbnail") this.activeThumbnailJobs++;
		this.activeJobs++;
		this.track(
			this.media
				.run(claim)
				.catch((err) => logger.error({ err, kind }, "Media task failed"))
				.finally(() => {
					this.activeJobs--;
					if (ai) {
						this.activeAiJobs--;
						this.releaseIfStopped();
					}
					if (kind === "thumbnail") this.activeThumbnailJobs--;
					this.requestPoll();
				}),
		);
		return true;
	}

	private async poll() {
		if (!this.isRunning || this.isPolling) {
			return;
		}
		this.clearRefill();
		this.isPolling = true;
		this.pollRequested = false;

		try {
			this.hasMedia = (await this.media?.hasDue()) ?? false;
			this.hasRegions = (await this.media?.hasRegions?.()) ?? false;
			const claimPending = await prepareClaims(
				this.jobRepo,
				this.concurrency,
				this.aiConcurrency,
			);
			if (!this.isRunning) return;
			const claim: RunWorker["claimPending"] = (limit, options) =>
				this.isRunning ? claimPending(limit, options) : Promise.resolve([]);
			try {
				if (!this.offloading) await this.pollAiStage(claim);
			} catch (error) {
				logger.error({ err: error }, "Failed to advance AI job stage");
			}

			// 2. Keep thumbnail warming in its own single-worker pool. A burst of
			// cache misses must not consume the general job concurrency.
			if (
				this.activeThumbnailJobs < 1 &&
				this.preferThumbnailState &&
				(await this.startMedia("thumbnail"))
			) {
				this.preferThumbnailState = false;
			} else if (this.activeThumbnailJobs < 1) {
				const jobs = await claim(1, {
					includeTypes: Array.from(this.thumbnailJobTypes),
				});
				this.preferThumbnailState = jobs.length > 0;
				if (!jobs.length) await this.startMedia("thumbnail");
				for (const job of jobs) {
					this.track(this.processJob(job));
				}
			}

			// 3. Keep source exports in a single-worker pool. A TAR export is
			// disk-backed, but concurrent archives still multiply stream buffers and
			// database page memory.
			if (this.activeExportJobs < 1) {
				const jobs = await claim(1, {
					includeTypes: Array.from(this.exportJobTypes),
				});
				for (const job of jobs) {
					this.track(this.processJob(job));
				}
			}

			// 4. Poll Other Jobs
			// "concurrency" is treated as the limit for NON-AI jobs in this independent pool model
			const activeOtherJobs =
				this.activeJobs -
				this.activeAiJobs -
				this.activeThumbnailJobs -
				this.activeExportJobs;
			if (activeOtherJobs < this.concurrency) {
				const slots = this.concurrency - activeOtherJobs;
				if (slots > 0) {
					const preferSingle = this.generalClaims >= SingleAdmissionInterval;
					const reserved =
						preferSingle && (await this.startMedia("metadata")) ? 1 : 0;
					const jobs =
						slots <= reserved
							? []
							: await claim(slots - reserved, {
									...(preferSingle ? { preferStandalone: true } : {}),
									excludeTypes: [
										...this.aiJobTypes,
										...this.thumbnailJobTypes,
										...this.exportJobTypes,
									],
								});
					this.generalClaims =
						(preferSingle ? 0 : this.generalClaims) + jobs.length;
					for (const job of jobs) {
						this.track(this.processJob(job));
					}
					for (let free = slots - reserved - jobs.length; free > 0; free--)
						if (!(await this.startMedia("metadata"))) break;
				}
			}
		} catch (error) {
			logger.error({ err: error }, "Error polling for jobs");
		} finally {
			this.isPolling = false;
			this.releaseIfStopped();
			if (this.isRunning) {
				const nextDelay = this.pollRequested ? 0 : this.pollIntervalMs;
				this.pollRequested = false;
				this.schedulePoll(nextDelay);
			}
		}
	}

	private async pollAiStage(claim: RunWorker["claimPending"]) {
		if (this.offloadRetryDelayMs) {
			this.releaseStage();
			return;
		}
		const slots = this.aiConcurrency - this.activeAiJobs;
		if (slots <= 0) return;
		for (let checked = 0; checked < workerAiStages.length; checked++) {
			const includeTypes = [...workerAiStages[this.stageIndex]];
			const cutoff = this.stageStartedAt ?? new Date();
			const kind =
				includeTypes[0] === "auto_tagging"
					? "tagging"
					: includeTypes[0] === "extract_ccip_vector"
						? "ccip"
						: undefined;
			const tryMedia = async () => {
				if (this.mediaStageClaims >= SingleAdmissionInterval) return false;
				const vector =
					includeTypes[0] === "extract_ccip_vector"
						? "ccip"
						: includeTypes[0] === "extract_embedding_vector"
							? "gemma2"
							: null;
				const tryRegion = async () => {
					if (!vector || !this.hasRegions || !this.isRunning) return false;
					const run = await this.media?.nextRegion(vector, this.aiConcurrency);
					if (!run) return false;
					this.activeJobs++;
					this.activeAiJobs++;
					this.track(
						run()
							.catch((err) =>
								logger.error({ err }, "Region vector task failed"),
							)
							.finally(() => {
								this.activeJobs--;
								this.activeAiJobs--;
								this.releaseIfStopped();
								this.requestPoll();
							}),
					);
					return true;
				};
				const tryWhole = () => (kind ? this.startMedia(kind) : false);
				const started = this.preferRegion
					? (await tryRegion()) || (await tryWhole())
					: (await tryWhole()) || (await tryRegion());
				if (!started) return false;
				if (kind === "ccip") this.preferRegion = !this.preferRegion;
				this.stageStartedAt = cutoff;
				this.mediaStageClaims++;
				this.needsOffload = true;
				return true;
			};
			if (this.stageStartedAt && this.stageClaims >= SingleAdmissionInterval) {
				this.stageClaims = 0;
				if (await tryMedia()) return;
				const [single] = await claim(1, {
					includeTypes,
					standaloneOnly: true,
				});
				if (single) {
					this.track(this.processJob(single));
					return;
				}
			}
			const work = await claim(slots, {
				includeTypes,
				createdBefore: cutoff,
				preferStandalone: true,
				...(this.jobRepo.finishAiBatch && {
					groupAi: true,
					maxAiClaimItems: SingleAdmissionInterval - this.stageClaims,
				}),
			});
			if (work.length) {
				this.stageStartedAt = cutoff;
				const groups = groupAiClaims(work);
				// Count images so batching does not postpone late standalone requests for 16 groups.
				this.stageClaims += work.length;
				this.needsOffload = true;
				for (const group of groups) {
					if (group.length === 1) this.track(this.processJob(group[0]));
					else this.track(this.processAiGroup(group));
				}
				return;
			}
			if (await tryMedia()) return;
			if (this.activeAiJobs) return;
			// Admit one late arrival before closing this snapshot. Continuous submissions
			// must not extend the current model's turn indefinitely.
			if (this.stageStartedAt && !this.admittedLateSingle) {
				this.admittedLateSingle = true;
				const extra = await claim(1, {
					includeTypes,
					standaloneOnly: true,
				});
				if (extra.length) {
					this.track(this.processJob(extra[0]));
					return;
				}
			}
			if (this.needsOffload) {
				this.releaseStage();
				return;
			}
			this.advanceStage();
		}
	}

	private advanceStage() {
		this.mediaStageClaims = 0;
		this.stageStartedAt = undefined;
		this.stageClaims = 0;
		this.admittedLateSingle = false;
		this.stageIndex = (this.stageIndex + 1) % workerAiStages.length;
	}

	private releaseStage() {
		if (this.offloading || Date.now() < this.offloadRetryAt) return;

		this.offloading = Promise.resolve()
			.then(() => this.offload())
			.then(
				() => {
					if (this.offloadRetryDelayMs)
						logger.info("AI job stage offload recovered");
					this.offloadRetryDelayMs = 0;
					this.offloadRetryAt = 0;
					this.needsOffload = false;
					this.advanceStage();
				},
				(err) => {
					this.offloadRetryDelayMs = Math.min(
						MAX_OFFLOAD_RETRY_MS,
						Math.max(INITIAL_OFFLOAD_RETRY_MS, this.offloadRetryDelayMs * 2),
					);
					this.offloadRetryAt = Date.now() + this.offloadRetryDelayMs;
					logger.error(
						{ err, retryDelayMs: this.offloadRetryDelayMs },
						this.isRunning
							? "Failed to offload AI job stage"
							: "Failed to offload stopped job worker",
					);
				},
			)
			.finally(() => {
				this.offloading = undefined;
				if (!this.needsOffload) this.requestPoll();
			});
	}

	private releaseIfStopped() {
		if (
			!this.isRunning &&
			!this.isPolling &&
			!this.activeAiJobs &&
			this.needsOffload
		) {
			this.releaseStage();
		}
	}

	private schedulePoll(delayMs: number): void {
		if (!this.isRunning) {
			return;
		}
		if (this.timeoutId) {
			if (delayMs !== 0) {
				return;
			}
			clearTimeout(this.timeoutId);
			this.timeoutId = null;
		}
		this.timeoutId = setTimeout(() => {
			this.timeoutId = null;
			this.track(this.poll());
		}, delayMs);
	}

	private clearRefill() {
		clearTimeout(this.refillTimer);
		this.refillTimer = undefined;
	}

	// Give siblings that finish together one chance to share the next
	// claim transaction. Never delay an empty pool or a new submission.
	private refillAfterMedia() {
		const active =
			this.activeJobs -
			this.activeAiJobs -
			this.activeThumbnailJobs -
			this.activeExportJobs;
		if (active === 0) return this.requestPoll();
		if (!this.isRunning || this.pollRequested || this.refillTimer) return;
		this.refillTimer = setTimeout(
			() => this.requestPoll(),
			Math.min(MEDIA_REFILL_DELAY_MS, this.pollIntervalMs),
		);
	}

	private requestPoll(): void {
		if (!this.isRunning || this.pollRequested) {
			return;
		}
		this.clearRefill();
		this.pollRequested = true;
		if (!this.isPolling) {
			this.schedulePoll(0);
		}
	}

	private async cancellationBeforeStart(id: string) {
		for (let attempt = 0; ; attempt++) {
			try {
				return await this.jobRepo.isCancellationRequested(id);
			} catch (error) {
				if (attempt >= 2) throw error;
				await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
			}
		}
	}
	private async processAiGroup(group: Job[]) {
		this.activeAiJobs++;
		this.activeJobs++;
		try {
			await executeAiGroup(
				group,
				this.jobRepo,
				{
					prepare: (job, signal, output) =>
						this.prepareAttempt(job, signal, output),
					commit: (job, outcome, output) =>
						this.commitAttempt(job, outcome, output),
					notify: (job, output, notifyParent) =>
						this.notifyAttempt(job, "completed", output, notifyParent),
				},
				JobHeartbeatMs,
			);
		} catch (error) {
			logger.error(
				{ err: error, jobId: group[0].id },
				"Unable to confirm AI batch",
			);
		} finally {
			this.activeAiJobs--;
			this.activeJobs--;
			this.releaseIfStopped();
			this.requestPoll();
		}
	}

	private async prepareAttempt(
		job: Job,
		signal: AbortSignal,
		output: JobOutput,
	) {
		const attemptCount = job.attemptCount ?? 0;
		let outcome: JobAttemptOutcome;
		let started = false;
		try {
			if (await this.cancellationBeforeStart(job.id))
				outcome = { status: "cancelled" };
			else {
				started = true;
				const result = await this.processor(job, signal, output);
				outcome = {
					status: "completed",
					result:
						result !== undefined ? toJsonSafeValue(result) : { success: true },
				};
			}
		} catch (error) {
			const retryable = !started || shouldRetryJob(job, error);
			logger.warn(
				{ err: error, jobId: job.id, attemptCount, retryable },
				"Job processor failed",
			);
			outcome = {
				status: "failed",
				error: error instanceof Error ? error.message : String(error),
				...(retryable && { retryable: true }),
				...(!started && { beforeStart: true }),
			};
		}
		return outcome;
	}
	private async commitAttempt(
		job: Job,
		outcome: JobAttemptOutcome,
		output: JobOutput,
	) {
		try {
			await this.finishAttempt(
				job,
				outcome,
				output.media || output.write || output.progress || output.afterCommit
					? output
					: undefined,
			);
		} catch (error) {
			// Only a known rolled-back output error may be submitted as a failure.
			if (!(error instanceof JobOutputError)) throw error;
			const cause = error.cause;
			logger.warn({ err: cause, jobId: job.id }, "Job output rolled back");
			await this.finishAttempt(
				job,
				{
					status: "failed",
					error: cause instanceof Error ? cause.message : String(cause),
					retryable: shouldRetryJob(job, cause),
				},
				output.media ? { media: output.media } : undefined,
			);
		}
	}
	private async processJob(job: Job) {
		const attemptCount = job.attemptCount ?? 0;
		this.activeJobs++;
		const isAiJob = this.aiJobTypes.has(job.type);
		const isThumbnailJob = this.thumbnailJobTypes.has(job.type);
		const isExportJob = this.exportJobTypes.has(job.type);
		const startedAt = Date.now();
		if (isAiJob) {
			this.activeAiJobs++;
		}
		if (isThumbnailJob) {
			this.activeThumbnailJobs++;
		}
		if (isExportJob) {
			this.activeExportJobs++;
		}
		const controller = new AbortController();
		const output: JobOutput = {};
		let renewing = false;
		const heartbeatId = setInterval(() => {
			if (renewing) return;
			renewing = true;
			this.track(
				this.jobRepo
					.renewLease(job.id, attemptCount, job.claimToken)
					.then(async (renewed) => {
						if (renewed) await output.media?.heartbeat();
						if (!renewed) {
							clearInterval(heartbeatId);
							controller.abort(new Error("Job lease lost or cancelled"));
							logger.warn(
								{ jobId: job.id, attemptCount },
								"Job heartbeat rejected",
							);
						}
					})
					.catch((error) =>
						logger.error(
							{ err: error, jobId: job.id },
							"Failed to update job heartbeat",
						),
					)
					.finally(() => {
						renewing = false;
					}),
			);
		}, JobHeartbeatMs);
		logger.info(
			{
				jobId: job.id,
				type: job.type,
				mediaSourceId: job.mediaSourceId,
				parentId: job.parentId,
				isAiJob,
			},
			"Job started",
		);
		try {
			const outcome = await this.prepareAttempt(job, controller.signal, output);
			await this.commitAttempt(job, outcome, output);
			logger.info(
				{ jobId: job.id, attemptCount, durationMs: Date.now() - startedAt },
				"Job attempt finished",
			);
		} catch (error) {
			// A storage failure can mean the commit succeeded. Let the lease settle
			// instead of converting an uncertain commit into a second outcome.
			logger.error(
				{ err: error, jobId: job.id, attemptCount },
				"Unable to confirm job attempt",
			);
		} finally {
			clearInterval(heartbeatId);
			await output.media
				?.cleanup()
				.catch((err) =>
					logger.warn({ err }, "Failed to clean media staging files"),
				);
			this.activeJobs--;
			if (isAiJob) {
				this.activeAiJobs--;
				this.releaseIfStopped();
			}
			if (isThumbnailJob) {
				this.activeThumbnailJobs--;
			}
			if (isExportJob) {
				this.activeExportJobs--;
			}
			if (job.type === "processMedia") this.refillAfterMedia();
			else this.requestPoll();
		}
	}

	private async finishAttempt(
		job: Job,
		outcome: JobAttemptOutcome,
		output?: JobOutput,
	): Promise<void> {
		const status = await this.jobRepo.finishAttempt(
			job.id,
			job.attemptCount ?? 0,
			outcome,
			job.claimToken,
			output,
		);
		if (!status) {
			logger.warn(
				{ jobId: job.id, attemptCount: job.attemptCount ?? 0 },
				"Discarded outcome for stale job attempt",
			);
			return;
		}
		await this.notifyAttempt(job, status, output, true);
	}
	private async notifyAttempt(
		job: Job,
		status: NonNullable<Awaited<ReturnType<RunWorker["finishAttempt"]>>>,
		output: JobOutput | undefined,
		notifyParent: boolean,
	) {
		// Notification failures cannot undo a committed outcome or turn success into failure.
		try {
			if (status === "pending") {
				RealtimeEventBus.publishJob("job-retried", {
					jobId: job.id,
					message: "Automatic retry scheduled",
				});
				return;
			}
			if (job.type === "import_upload" && status !== "failed") {
				const { cleanupReplayedUpload } =
					await import("../services/import-submission-retry");
				await cleanupReplayedUpload(job);
			}
			const batch = readImportBatch(job);
			if (status === "completed") {
				if (job.type === "source_restore") {
					const payload = sourceRestoreJobPayloadSchema(job.payload);
					if (
						!(payload instanceof type.errors) &&
						isJobTransferPath(job.id, payload.inputPath)
					)
						await removeJobTransferFile(payload.inputPath);
				}
				output?.afterCommit?.();
				RealtimeEventBus.publishJob("job-completed", {
					jobId: job.id,
					...(batch && { importBatchId: batch.importBatchId }),
					message: "Job completed",
				});
			} else if (status === "failed") {
				RealtimeEventBus.publishJob("job-failed", {
					jobId: job.id,
					...(batch && { importBatchId: batch.importBatchId }),
					error: PublicJobFailureMessage,
				});
			} else {
				if (job.artifactPath) await removeJobTransferFile(job.artifactPath);
				RealtimeEventBus.publishJob("job-cancelled", {
					jobId: job.id,
					...(batch && { importBatchId: batch.importBatchId }),
					message: "Job cancelled",
				});
			}
			if (!notifyParent) return;
			if (batch) {
				await notifyBatchState(this.jobRepo, batch.importBatchId);
				return;
			}
			const parentId = job.parentId;
			if (parentId) {
				const parent = await this.jobRepo.findById(parentId);
				const parentStatus = parent?.status;
				if (output?.progress && parentStatus === "in_progress") {
					const progress = batchParentPayloadSchema(parent?.payload);
					if (!(progress instanceof type.errors))
						RealtimeEventBus.publishJob("job-progress", {
							jobId: parentId,
							processed: progress.processed,
							total: progress.total,
						});
				}
				if (parentStatus === "failed")
					RealtimeEventBus.publishJob("job-failed", {
						jobId: parentId,
						error: "A batch job failed or was cancelled",
					});
				else if (parentStatus === "completed")
					RealtimeEventBus.publishJob("job-completed", {
						jobId: parentId,
						message: "Batch completed",
					});
			}
		} catch (error) {
			logger.error(
				{ err: error, jobId: job.id },
				"Failed to notify committed job outcome",
			);
		}
	}

	private async recoverStaleJobs() {
		try {
			const count = await this.jobRepo.requeueStaleInProgress();
			if (await this.media?.recoverExpired(100)) this.requestPoll();
			if (count > 0) {
				logger.warn({ count }, "Requeued stale in-progress jobs");
				this.requestPoll();
			}
			try {
				const orphaned = await cleanupOrphanedJobTransferFiles(
					this.jobRepo.findById.bind(this.jobRepo),
				);
				if (orphaned.removedFiles > 0) {
					logger.info(
						{
							removedFiles: orphaned.removedFiles,
							removedBytes: orphaned.removedBytes,
						},
						"Removed orphaned job transfer files",
					);
				}
			} catch (error) {
				logger.error(
					{ err: error },
					"Failed to clean up orphaned transfer files",
				);
			}
			await cleanupExpiredJobTransferFiles(
				Date.now(),
				this.jobRepo.findById.bind(this.jobRepo),
			);
		} catch (error) {
			logger.error(
				{ err: error },
				"Failed to recover stale jobs or clean up transfer files",
			);
		}
	}
}
