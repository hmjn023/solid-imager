import { markSourcePath } from "../services/source-sync-lease";
/**
 * FileWatcherService - Manages file system monitoring for media sources
 *
 * Refactored to use MediaProcessingService as the unified entry point.
 */

import path from "node:path";
import { localConnectionSchema } from "@solid-imager/core/sources";
import { RealtimeEventBus } from "~/infrastructure/events/realtime-event-bus";
import { FileWatcherManager } from "~/infrastructure/jobs/file-watcher-manager";
import { deleteThumbnail } from "~/infrastructure/jobs/thumbnails";
import { logger } from "~/infrastructure/logger";
import {
	MediaRepository,
	DrizzleSourceRepository,
} from "~/infrastructure/db/repositories";
import { services } from "~/infrastructure/service-registry";
import { ccipVectorService } from "~/infrastructure/services/ccip-vector-service";
import { DirectorySyncService } from "~/infrastructure/services/directory-sync-service";
import { MediaProcessingService } from "~/infrastructure/services/media-processing-service";
import { ServerMediaStorage } from "~/infrastructure/storage/server-media-storage";

const sourceRepo = DrizzleSourceRepository;

// Supported file extensions for media detection
const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp"];
const VIDEO_EXTENSIONS = [".mp4", ".webm", ".mov"];
const AUDIO_EXTENSIONS = [".mp3", ".wav"];
const ALL_MEDIA_EXTENSIONS = [
	...IMAGE_EXTENSIONS,
	...VIDEO_EXTENSIONS,
	...AUDIO_EXTENSIONS,
];

/**
 * Handles file addition events from the file system watcher.
 * Uses MediaProcessingService for unified registration and job queuing.
 */
async function handleFileAdded(
	mediaSourceId: string,
	relativePath: string,
): Promise<void> {
	try {
		// Check if file is a supported media type
		const ext = path.extname(relativePath).toLowerCase();
		if (!ALL_MEDIA_EXTENSIONS.includes(ext)) {
			return;
		}

		// Check if media already exists (to avoid duplicates from rapid events)
		const existing = await MediaRepository.findByPath(
			mediaSourceId,
			relativePath,
		);
		if (existing) {
			return;
		}

		// Use MediaProcessingService for unified registration and processing
		await MediaProcessingService.registerAndProcess(
			mediaSourceId,
			relativePath,
			// No context metadata for file watcher - metadata is extracted by the job
		);
	} catch (error) {
		logger.error(
			{ err: error, mediaSourceId, relativePath },
			"Failed to handle file added",
		);
	}
}

/**
 * Handles file deletion events from the file system watcher.
 * Removes the media from the database and deletes the thumbnail.
 */
async function handleFileDeleted(
	mediaSourceId: string,
	relativePath: string,
): Promise<void> {
	try {
		// Find media by path
		const media = await MediaRepository.findByPath(mediaSourceId, relativePath);

		if (!media) {
			return;
		}

		// Delete from database
		await MediaRepository.delete(media.id);
		try {
			await ccipVectorService.delete(media.id);
		} catch (error) {
			logger.warn(
				{ err: error, mediaId: media.id },
				"Failed to delete CCIP vector for removed media",
			);
		}

		// Delete thumbnail
		await deleteThumbnail(mediaSourceId, media.id);

		// Notify
		RealtimeEventBus.publishSource(mediaSourceId, "media-deleted", {
			filePath: media.filePath,
			mediaId: media.id,
			timestamp: new Date().toISOString(),
		});
	} catch (error) {
		logger.error(
			{ err: error, mediaSourceId, relativePath },
			"Failed to handle file deleted",
		);
	}
}

/**
 * Handles file change events from the file system watcher.
 * Updates the media metadata and queues reprocessing.
 */
async function handleFileChanged(
	mediaSourceId: string,
	relativePath: string,
): Promise<void> {
	try {
		const source = await sourceRepo.findById(mediaSourceId);
		if (source?.type !== "local") {
			return;
		}

		const basePath = (source.connectionInfo as { path: string }).path;
		const fullPath = path.join(basePath, relativePath);

		// Find media by path
		const media = await MediaRepository.findByPath(mediaSourceId, relativePath);

		if (!media) {
			// Treat as new file
			await handleFileAdded(mediaSourceId, relativePath);
			return;
		}

		// Update file metadata (size, dimensions, mtime)
		const fileMetadata = await ServerMediaStorage.getFileMetadata(fullPath);
		await MediaRepository.update(media.id, {
			width: fileMetadata.width,
			height: fileMetadata.height,
			fileSize: fileMetadata.size,
			modifiedAt: fileMetadata.modifiedAt,
		});

		// Queue processMedia job for thumbnail regeneration and metadata re-extraction
		const jobRepo = services.getJobRepository();
		if (jobRepo.requestMediaProcessing)
			await jobRepo.requestMediaProcessing(mediaSourceId, media.id);
		else
			await jobRepo.create({
				type: "processMedia",
				mediaSourceId,
				payload: {
					mediaId: media.id,
					sourcePath: basePath,
				},
			});

		// Notify
		RealtimeEventBus.publishSource(mediaSourceId, "media-changed", {
			mediaId: media.id,
			filePath: media.filePath,
		});
	} catch (error) {
		logger.error(
			{ err: error, mediaSourceId, relativePath },
			"Failed to handle file changed",
		);
	}
}

/**
 * Starts file system monitoring for a media source.
 */
export async function startMonitoring(mediaSourceId: string): Promise<void> {
	const generation = FileWatcherManager.beginStart(mediaSourceId);
	const isCurrent = () =>
		FileWatcherManager.isCurrentStart(mediaSourceId, generation);
	let activated = false;
	let buffering = true;
	const pendingEvents: Array<() => Promise<void>> = [];
	const handle = async (
		callback: (sourceId: string, filePath: string) => Promise<void>,
		filePath: string,
	) => {
		if (!isCurrent()) return;
		await markSourcePath(
			mediaSourceId,
			filePath,
			callback === handleFileDeleted ? "delete" : "upsert",
		);
		if (!isCurrent()) return;
		if (buffering) pendingEvents.push(() => callback(mediaSourceId, filePath));
		else await callback(mediaSourceId, filePath);
	};
	try {
		await FileWatcherManager.prepareStart(mediaSourceId, generation);
		if (!isCurrent()) return;
		const source = await sourceRepo.findById(mediaSourceId);
		if (!isCurrent() || source?.type !== "local") {
			return;
		}

		const basePath = localConnectionSchema.parse(source.connectionInfo).path;

		// Cover the directory before scanning. Events during preparation are
		// replayed after the scan so registration/deletion cannot race its snapshot.
		const ready = await FileWatcherManager.start(
			mediaSourceId,
			basePath,
			{
				onAdd: (filePath) => handle(handleFileAdded, filePath),
				onDelete: (filePath) => handle(handleFileDeleted, filePath),
				onChange: (filePath) => handle(handleFileChanged, filePath),
			},
			generation,
		);
		if (!ready || !isCurrent()) return;
		// The watcher can take time to initialize; recheck the path before IO.
		const currentSource = await sourceRepo.findById(mediaSourceId);
		if (
			!isCurrent() ||
			currentSource?.type !== "local" ||
			localConnectionSchema.parse(currentSource.connectionInfo).path !==
				basePath
		)
			return;
		const result = await DirectorySyncService.syncMediaSource(mediaSourceId, {
			basePath,
			isCurrent,
		});
		// A completed scan with per-file errors still provides a baseline for
		// monitoring. Keep its error status/counts while replaying queued events.
		if (!isCurrent() || (!result.success && result.failureKind !== "partial"))
			return;
		for (let index = 0; index < pendingEvents.length; index++) {
			if (!isCurrent()) return;
			await pendingEvents[index]();
		}
		pendingEvents.length = 0;
		buffering = false;
		activated = true;
	} catch (error) {
		logger.error({ err: error, mediaSourceId }, "Failed to start monitoring");
	} finally {
		if (!activated && isCurrent()) {
			try {
				await FileWatcherManager.stop(mediaSourceId);
			} catch (error) {
				logger.error(
					{ err: error, mediaSourceId },
					"Failed to close uninitialized watcher",
				);
			}
		}
	}
}

/**
 * Stops file system monitoring for a media source.
 */
export async function stopMonitoring(mediaSourceId: string): Promise<void> {
	await FileWatcherManager.stop(mediaSourceId);
}

/**
 * Starts monitoring for all local media sources.
 */
export async function startMonitoringAll(): Promise<void> {
	const sources = await sourceRepo.findAll();

	for (const source of sources) {
		if (source.type === "local") {
			await startMonitoring(source.id);
		}
	}
}

export const FileWatcherService = {
	startMonitoring,
	stopMonitoring,
	startMonitoringAll,
};
