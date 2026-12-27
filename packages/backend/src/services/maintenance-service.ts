import { activeRuns as jobs } from "@solid-imager/db";

import { and, inArray, sql } from "drizzle-orm";
import { ResourceConflictError } from "@solid-imager/core/errors";
import fs from "node:fs/promises";
import path from "node:path";
import type { MediaMaintenanceRepository } from "@solid-imager/core/media";
import type { SourceRepository } from "@solid-imager/core/sources";
import type { RunAdmission } from "@solid-imager/core/jobs";
import { getSourceCacheDir } from "../jobs/thumbnails";
import { logger } from "../logger";

type MaintenanceMediaIndex = Pick<
	MediaMaintenanceRepository,
	"findAllMediaIndices" | "findIdsWithMissingGenerationInfo"
>;

function isForeignKeyViolation(error: unknown): boolean {
	// Drizzle wraps the driver error. Bun SQL exposes the SQLSTATE as errno.
	const cause = error instanceof Error && error.cause ? error.cause : error;
	return (
		typeof cause === "object" &&
		cause !== null &&
		(("code" in cause && cause.code === "23503") ||
			("errno" in cause && cause.errno === "23503"))
	);
}

export class MaintenanceService {
	constructor(
		private readonly mediaRepo: MaintenanceMediaIndex,
		private readonly jobRepo: RunAdmission,
		private readonly sourceRepo: SourceRepository,
	) {}

	/**
	 * Performs startup checks to ensure data consistency and recovery.
	 */
	async performStartupChecks(signal?: AbortSignal): Promise<void> {
		logger.info("Starting startup checks...");
		try {
			await this.queueMissingMetadata();
			if (signal?.aborted) return;
			await this.queueMissingThumbnails();
			// Initial directory sync is not a persistent job. After repairing
			// registered media, rescan local sources for files lost on interruption
			// and restore their watchers. Sources are processed sequentially.
			const { FileWatcherService } =
				await import("../jobs/file-watcher-service");
			if (!signal?.aborted) await FileWatcherService.startMonitoringAll(signal);
			logger.info("Startup checks completed.");
		} catch (err) {
			logger.error({ err }, "Startup checks failed");
		}
	}

	private async queueMissingMetadata() {
		try {
			const missing = await this.mediaRepo.findIdsWithMissingGenerationInfo();
			if (missing.length === 0) {
				return;
			}

			logger.info(
				{ count: missing.length },
				"Found media with missing metadata. Queueing jobs...",
			);
			// If metadata is missing, we prioritize fetching it.
			// We skip thumbnail generation here to avoid redundant work, assuming queueMissingThumbnails handles that.
			await this.dispatchJobs(missing, { skipThumbnailGeneration: true });
		} catch (error) {
			logger.error({ err: error }, "Failed to queue missing metadata jobs");
		}
	}

	private async queueMissingThumbnails() {
		// Snapshot each source once per scan, never across startup checks.
		const thumbnailsBySource = new Map<string, Set<string>>();
		const timings = { dbFetchMs: 0, directoryScanMs: 0, jobDispatchMs: 0 };
		try {
			const BATCH_SIZE = 1000;
			let lastId: string | undefined;
			let hasMore = true;

			while (hasMore) {
				const fetchStartedAt = performance.now();
				const batch = await this.mediaRepo.findAllMediaIndices({
					limit: BATCH_SIZE,
					afterId: lastId,
				});
				timings.dbFetchMs += performance.now() - fetchStartedAt;

				if (batch.length === 0) {
					hasMore = false;
					break;
				}

				const missingInBatch = await this.findMissingThumbnails(
					batch,
					thumbnailsBySource,
					timings,
				);

				if (this.jobRepo.requestMediaProcessing) {
					const { backfillMediaPage } = await import("./media-state-service");
					const cached = new Set(
						batch
							.filter((item) =>
								thumbnailsBySource.get(item.mediaSourceId)?.has(item.id),
							)
							.map((item) => item.id),
					);
					try {
						await backfillMediaPage(
							batch.map((item) => item.id),
							(id) => cached.has(id),
						);
					} catch (err) {
						logger.error(
							{ err, afterId: lastId },
							"Unable to inventory existing media outputs",
						);
					}
				}
				if (missingInBatch.length > 0) {
					logger.info(
						{ count: missingInBatch.length, afterId: lastId },
						"Found media with missing thumbnails in batch. Queueing jobs...",
					);
					const dispatchStartedAt = performance.now();
					await this.dispatchJobs(missingInBatch, {
						skipMetadataExtraction: true,
					});
					timings.jobDispatchMs += performance.now() - dispatchStartedAt;
				}

				lastId = batch.at(-1)?.id ?? lastId;
				if (batch.length < BATCH_SIZE) {
					hasMore = false;
				}
			}
		} catch (error) {
			logger.error({ err: error }, "Failed to queue missing thumbnail jobs");
		} finally {
			logger.info(
				{ ...timings, cachedSources: thumbnailsBySource.size },
				"Startup thumbnail check timings",
			);
		}
	}

	private async findMissingThumbnails(
		batch: { id: string; mediaSourceId: string; filePath: string }[],
		thumbnailsBySource: Map<string, Set<string>>,
		timings: { directoryScanMs: number },
	) {
		const missing: typeof batch = [];
		const mediaBySource = this.groupMediaBySource(batch);

		for (const [sourceId, items] of mediaBySource) {
			let existingFiles = thumbnailsBySource.get(sourceId);
			if (!existingFiles) {
				const scanStartedAt = performance.now();
				const files = await this.getExistingThumbnails(sourceId);
				timings.directoryScanMs += performance.now() - scanStartedAt;
				// Do not cache read failures: a later page may recover.
				if (!files) {
					continue;
				}
				existingFiles = files;
				thumbnailsBySource.set(sourceId, files);
			}

			for (const item of items) {
				if (!existingFiles.has(item.id)) {
					missing.push(item);
				}
			}
		}
		return missing;
	}

	private groupMediaBySource(
		batch: { id: string; mediaSourceId: string; filePath: string }[],
	) {
		const mediaBySource = new Map<string, typeof batch>();
		for (const media of batch) {
			if (!mediaBySource.has(media.mediaSourceId)) {
				mediaBySource.set(media.mediaSourceId, []);
			}
			mediaBySource.get(media.mediaSourceId)?.push(media);
		}
		return mediaBySource;
	}

	private async getExistingThumbnails(sourceId: string) {
		const cacheDir = getSourceCacheDir(sourceId);
		try {
			let files = await fs.readdir(cacheDir);
			const journals = files.filter((file) => file.startsWith(".processing-"));
			if (journals.length) {
				const { recoverThumbnailPublication } =
					await import("../jobs/thumbnails");
				for (const journal of journals)
					await recoverThumbnailPublication(cacheDir, journal, true);
				files = await fs.readdir(cacheDir);
			}
			return new Set(files.map((f) => path.basename(f, path.extname(f))));
		} catch (error) {
			if ((error as { code?: string }).code === "ENOENT") {
				return new Set<string>();
			}
			logger.warn(
				{ err: error, sourceId },
				"Failed to read thumbnail directory",
			);
			return null;
		}
	}

	private async dispatchJobs(
		items: { id: string; mediaSourceId: string; filePath: string }[],
		options: {
			skipMetadataExtraction?: boolean;
			skipThumbnailGeneration?: boolean;
		},
	) {
		// Resolve source paths efficiently
		const sourceIds = [...new Set(items.map((i) => i.mediaSourceId))];
		const sources = new Map<string, string>(); // id -> path

		await Promise.all(
			sourceIds.map(async (sid) => {
				const source = await this.sourceRepo.findById(sid);
				if (source?.type === "local") {
					// For local sources, we expect connectionInfo to have a path string
					const sourcePath = (source.connectionInfo as { path?: string }).path;
					if (typeof sourcePath === "string" && sourcePath) {
						sources.set(sid, sourcePath);
					} else {
						logger.warn(
							{ sourceId: sid },
							"Invalid local source config: path is missing or invalid",
						);
					}
				}
			}),
		);

		let queuedCount = 0;
		const batchSize = 500;
		for (let offset = 0; offset < items.length; offset += batchSize) {
			const pending = items
				.slice(offset, offset + batchSize)
				.flatMap((item) => {
					const sourcePath = sources.get(item.mediaSourceId);
					if (!sourcePath) return [];
					return [
						{
							type: "processMedia",
							mediaSourceId: item.mediaSourceId,
							payload: { mediaId: item.id, sourcePath, ...options },
						},
					];
				});
			if (this.jobRepo.requestMediaProcessing) {
				// A pre-upgrade job or an import parent can already own this recovery.
				const { db } = await import("../db");
				const target = sql<string>`${jobs.payload}->>'mediaId'`;
				const active = await db
					.select({ id: target })
					.from(jobs)
					.where(
						and(
							inArray(
								jobs.type,
								options.skipMetadataExtraction
									? ["processMedia", "generate_thumbnail"]
									: ["processMedia"],
							),
							inArray(jobs.status, ["pending", "in_progress"]),
							options.skipMetadataExtraction
								? undefined
								: sql`(${jobs.payload}->>'skipMetadataExtraction') IS DISTINCT FROM 'true'`,
							inArray(
								target,
								pending.map((item) => item.payload.mediaId),
							),
						),
					);
				const owned = new Set(active.map((item) => item.id));
				for (const job of pending) {
					if (owned.has(job.payload.mediaId)) continue;
					try {
						await this.jobRepo.requestMediaProcessing(
							job.mediaSourceId,
							job.payload.mediaId,
							{ ...options, refresh: true, repairOnly: true },
						);
						queuedCount++;
					} catch (err) {
						logger.error(
							{ err, mediaId: job.payload.mediaId },
							"Unable to schedule media recovery",
						);
					}
				}
				continue;
			}
			if (pending.length > 1) {
				try {
					queuedCount += await this.jobRepo.enqueueMany(pending, {
						ignoreConflicts: true,
					});
					continue;
				} catch (err) {
					// Retry only a rejected statement. A dropped connection may have
					// committed the entire batch, and standalone jobs need not be unique.
					if (
						!(err instanceof ResourceConflictError) &&
						!isForeignKeyViolation(err)
					) {
						logger.error(
							{ err, count: pending.length },
							"Unable to confirm recovery job batch",
						);
						continue;
					}
					logger.warn(
						{ err },
						"Batch enqueue failed, retrying individual media",
					);
				}
			}
			for (const job of pending) {
				try {
					if (await this.jobRepo.createIfUnique(job)) queuedCount++;
				} catch (err) {
					logger.error(
						{ err, mediaId: job.payload.mediaId },
						"Failed to queue media process job",
					);
				}
			}
		}

		if (queuedCount > 0) {
			logger.info({ count: queuedCount }, "Dispatched recovery jobs");
		}
	}
}
