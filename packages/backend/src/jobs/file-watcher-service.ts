import { consumePublication } from "../storage/publication";
import {
	acknowledgeSourceChange,
	applySourceChange,
	markSourcePath,
	type PathChange,
} from "../services/source-sync-lease";
/**
 * FileWatcherService - Manages file system monitoring for media sources
 *
 * Refactored to use MediaProcessingService as the unified entry point.
 */

import path from "node:path";
import {
	localConnectionSchema,
	type DirectorySyncResult,
} from "@solid-imager/core/sources";
import { RealtimeEventBus } from "../events/realtime-event-bus";
import { FileWatcherManager } from "./file-watcher-manager";
import { deleteThumbnail } from "./thumbnails";
import { logger } from "../logger";
import { MediaRepository, DrizzleSourceRepository } from "../db/repositories";

import { ccipVectorService } from "../services/ccip-vector-service";
import { DirectorySyncService } from "../services/directory-sync-service";
import { MediaProcessingService } from "../services/media-processing-service";
import { refreshChangedMedia } from "../services/refresh-changed-media";

const sourceRepo = DrizzleSourceRepository;

// Supported file extensions for media detection
const IMAGE_EXTENSIONS = [
	".jpg",
	".jpeg",
	".png",
	".gif",
	".webp",
	".bmp",
	".psd",
];
const VIDEO_EXTENSIONS = [".mp4", ".webm", ".mov"];
const AUDIO_EXTENSIONS = [".mp3", ".wav"];
const ALL_MEDIA_EXTENSIONS = [
	...IMAGE_EXTENSIONS,
	...VIDEO_EXTENSIONS,
	...AUDIO_EXTENSIONS,
];

// An add can replace a deleted file while its unlink event is still buffered.
// Both event types must refresh a surviving row under the current path revision.
async function handleFileUpsert(
	mediaSourceId: string,
	relativePath: string,
	change: PathChange,
): Promise<void> {
	try {
		if (
			!ALL_MEDIA_EXTENSIONS.includes(path.extname(relativePath).toLowerCase())
		)
			return;
		const existing = await MediaRepository.findByPath(
			mediaSourceId,
			relativePath,
		);
		if (!existing) {
			await MediaProcessingService.registerAndProcess(
				mediaSourceId,
				relativePath,
			);
			await acknowledgeSourceChange(change);
			return;
		}
		const source = await sourceRepo.findById(mediaSourceId);
		if (source?.type !== "local") return;
		const basePath = localConnectionSchema.assert(source.connectionInfo).path;
		if (
			await consumePublication(
				mediaSourceId,
				relativePath,
				path.join(basePath, relativePath),
			)
		) {
			await acknowledgeSourceChange(change);
			return;
		}
		await refreshChangedMedia(mediaSourceId, existing.id, basePath, change);
	} catch (error) {
		logger.error(
			{ err: error, mediaSourceId, relativePath },
			"Failed to process added or changed file",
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
	change: PathChange,
): Promise<void> {
	try {
		// Find media by path
		const media = await MediaRepository.findByPath(mediaSourceId, relativePath);

		if (!media) {
			return;
		}

		// Delete from database
		if (
			!(await applySourceChange(change, async () => {
				await MediaRepository.delete(media.id);
			}))
		)
			return;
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
 * Starts file system monitoring for a media source.
 */
const preparing = new Map<string, Promise<DirectorySyncResult | undefined>>();
export function startMonitoring(mediaSourceId: string) {
	const task = FileWatcherManager.trackStart(prepareMonitoring(mediaSourceId));
	preparing.set(mediaSourceId, task);
	const done = () => {
		if (preparing.get(mediaSourceId) === task) preparing.delete(mediaSourceId);
	};
	void task.then(done, done);
	return task;
}

// Reconnect an offline root before scanning, so events during the scan are buffered.
async function sync(
	mediaSourceId: string,
	signal?: AbortSignal,
): Promise<DirectorySyncResult> {
	signal?.throwIfAborted();
	const pending = preparing.get(mediaSourceId);
	if (!pending && FileWatcherManager.isWatching(mediaSourceId))
		return DirectorySyncService.syncMediaSource(mediaSourceId);
	// Startup is shared with maintenance and other requests. Only detach this waiter.
	// stopAll closes unready handles and drains the tracked task after requests exit.
	const task = pending ?? startMonitoring(mediaSourceId);
	const cancelled = Promise.withResolvers<never>();
	const abort = () => cancelled.reject(signal?.reason);
	signal?.addEventListener("abort", abort, { once: true });
	try {
		const result = await Promise.race([task, cancelled.promise]);
		if (
			result &&
			(!result.success || FileWatcherManager.isWatching(mediaSourceId))
		)
			return result;
		// Never turn a rejected watcher startup into a successful one-shot scan.
		return {
			sourceId: mediaSourceId,
			added: result?.added ?? 0,
			deleted: result?.deleted ?? 0,
			failed: 1,
			success: false,
			failureKind: "fatal",
			error: "Source monitoring unavailable",
		};
	} finally {
		signal?.removeEventListener("abort", abort);
	}
}
async function prepareMonitoring(
	mediaSourceId: string,
): Promise<DirectorySyncResult | undefined> {
	const generation = FileWatcherManager.beginStart(mediaSourceId);
	const isCurrent = () =>
		FileWatcherManager.isCurrentStart(mediaSourceId, generation);
	let activated = false;
	let buffering = true;
	const pendingEvents: Array<() => Promise<void>> = [];
	const handle = async (
		callback: (
			sourceId: string,
			filePath: string,
			change: PathChange,
		) => Promise<void>,
		filePath: string,
	) => {
		if (!isCurrent()) return;
		const change = await markSourcePath(
			mediaSourceId,
			filePath,
			callback === handleFileDeleted ? "delete" : "upsert",
		);
		if (!isCurrent()) return;
		if (buffering)
			pendingEvents.push(() => callback(mediaSourceId, filePath, change));
		else await callback(mediaSourceId, filePath, change);
	};
	try {
		await FileWatcherManager.prepareStart(mediaSourceId, generation);
		if (!isCurrent()) return;
		const source = await sourceRepo.findById(mediaSourceId);
		if (!isCurrent() || source?.type !== "local") {
			return;
		}

		const basePath = localConnectionSchema.assert(source.connectionInfo).path;

		// Cover the directory before scanning. Events during preparation are
		// replayed after the scan so registration/deletion cannot race its snapshot.
		const ready = await FileWatcherManager.start(
			mediaSourceId,
			basePath,
			{
				onAdd: (filePath) => handle(handleFileUpsert, filePath),
				onDelete: (filePath) => handle(handleFileDeleted, filePath),
				onChange: (filePath) => handle(handleFileUpsert, filePath),
			},
			generation,
		);
		if (!ready || !isCurrent()) return;
		// The watcher can take time to initialize; recheck the path before IO.
		const currentSource = await sourceRepo.findById(mediaSourceId);
		if (
			!isCurrent() ||
			currentSource?.type !== "local" ||
			localConnectionSchema.assert(currentSource.connectionInfo).path !==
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
			return result;
		for (let index = 0; index < pendingEvents.length; index++) {
			if (!isCurrent()) return;
			await pendingEvents[index]();
		}
		pendingEvents.length = 0;
		buffering = false;
		activated = true;
		return result;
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
export async function startMonitoringAll(signal?: AbortSignal): Promise<void> {
	const sources = await sourceRepo.findAll();

	for (const source of sources) {
		if (signal?.aborted) return;
		if (source.type === "local") {
			await startMonitoring(source.id);
		}
	}
}

export const FileWatcherService = {
	sync,
	startMonitoring,
	stopMonitoring,
	startMonitoringAll,
};
