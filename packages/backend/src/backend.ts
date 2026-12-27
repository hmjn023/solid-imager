import "@solid-imager/core/ark-config";
import { pixivSessions } from "./services/pixiv-sessions";
import { createLocalClient } from "./api/local-client";
import { processMediaTicket } from "./jobs/media-tickets";
import { requestMediaProcessing, mediaTasks } from "./jobs/media-tasks";
import { RustAiClient } from "./ai/rust-ai-client";
import { closeDatabase, ensurePgliteReady } from "./db";
import { FileWatcherManager } from "./jobs/file-watcher-manager";
import {
	invalidateLibraryReads,
	jobBadgeCache,
	sourceMediaCountsCache,
} from "./services/library-read-cache";
import { DrizzleTransactionManager } from "./db/transaction-manager";
import { RealtimeEventBus } from "./events/realtime-event-bus";
import { NodeFileSystem } from "./file-system/node-file-system";
import { updateDownloadRateLimitConfig } from "./jobs/download-rate-limiter";
import { JobWorker } from "./jobs/job-worker";
import {
	generateThumbnail,
	processThumbnailGenerationJob,
} from "./jobs/thumbnails";
import { logger, updateLogLevel } from "./logger";
import { ImageProcessor } from "./processing/image-processor";
import {
	AuthorRepository,
	DrizzleCharacterRepository,
	IpRepository,
	JobRepository,
	MediaRepository,
	ProjectRepository,
	DrizzleSourceRepository as ActualSourceRepo,
	TagRepository,
} from "./db/repositories";
import { services } from "./service-registry";
import { configureCcipVectorService } from "./services/ccip-vector-service";
import { createCharacterService } from "@solid-imager/application/characters";
import {
	configureThumbnailJobHandlers,
	processJob,
} from "./services/job-dispatch-service";
import { MaintenanceService } from "./services/maintenance-service";
import { createMediaProcessingService } from "@solid-imager/application/media-processing";
import { ServerConfigService } from "./services/server-config-service";
import { startTagDictionarySchedule } from "./services/tag-dictionary-service";
import { ServerMediaStorage } from "./storage/server-media-storage";

import { recoverMediaPublications } from "./services/recover-media-publications";

function registerServices(configService: ServerConfigService) {
	logger.info("[Bootstrap] Initializing server services...");
	configureCcipVectorService(logger);
	configService.load();
	services.registerConfigService(configService);

	const config = configService.getConfig();

	// Initialize log level from config and subscribe to changes
	updateLogLevel(config.logging.level);
	updateDownloadRateLimitConfig(config.downloads);
	configService.onChange((newConfig) => {
		updateLogLevel(newConfig.logging.level);
		updateDownloadRateLimitConfig(newConfig.downloads);
	});

	// Register Repositories
	services.registerMediaRepository(MediaRepository);
	services.registerSourceRepository(ActualSourceRepo);
	services.registerTagRepository(TagRepository);
	services.registerAuthorRepository(AuthorRepository);
	services.registerProjectRepository(ProjectRepository);
	services.registerCharacterRepository(DrizzleCharacterRepository);
	services.registerIpRepository(IpRepository);

	const jobRepo = {
		...JobRepository,
		requestMediaProcessing,
		async requeueStaleInProgress() {
			await recoverMediaPublications();
			return JobRepository.requeueStaleInProgress();
		},
	};
	services.registerJobRepository(jobRepo);
	configureThumbnailJobHandlers({
		processThumbnailGenerationJob,
	});

	// Register Services
	services.registerMediaStorage(ServerMediaStorage);
	services.registerFileSystem(new NodeFileSystem());
	services.registerImageProcessor(ImageProcessor);

	// Initialize RustAiClient with config values
	const rustAiClient = new RustAiClient(config.ai);
	services.registerAiClient(rustAiClient);
	configService.onChange((newConfig) =>
		rustAiClient.updateConfig(newConfig.ai),
	);

	const jobWorker = new JobWorker(
		jobRepo,
		(job, signal, output) =>
			processJob(job, signal, output, processMediaTicket),
		() => rustAiClient.offload(),
		mediaTasks,
	);
	// Initialize worker with current config and subscribe to changes
	jobWorker.updateConfig(configService.getConfig());
	configService.onChange((newConfig) => jobWorker.updateConfig(newConfig));

	services.registerJobWorker(jobWorker);

	services.registerCharacterService(
		createCharacterService(
			services.getCharacterRepository(),
			services.getIpRepository(),
			DrizzleTransactionManager,
		),
	);

	// Register MediaProcessingService (Implementation)
	const mediaProcessingService = createMediaProcessingService({
		transactionManager: DrizzleTransactionManager,
		sourceRepo: services.getSourceRepository(),
		mediaRepo: services.getMediaRepository(),
		tagRepo: services.getTagRepository(),
		authorRepo: services.getAuthorRepository(),
		characterRepo: services.getCharacterRepository(),
		ipRepo: services.getIpRepository(),
		projectRepo: services.getProjectRepository(),
		jobRepo,
		imageProcessor: services.getImageProcessor(),
		mediaStorage: services.getMediaStorage(),
		logger,
		enableAutoTagging: config.jobs.enableAutoTagging,
		enableAutoCcipExtraction: config.jobs.enableAutoCcipExtraction,
		enableAutoEmbeddingExtraction: config.jobs.enableAutoEmbeddingExtraction,
		supportedExtensions: config.media.supportedExtensions,
		generateThumbnail,
		publishSourceEvent: (mediaSourceId, event, data) =>
			RealtimeEventBus.publishSource(mediaSourceId, event, data),
	});
	services.registerMediaProcessingService(mediaProcessingService);
	configService.onChange((newConfig) =>
		mediaProcessingService.updateConfig({
			enableAutoTagging: newConfig.jobs.enableAutoTagging,
			enableAutoCcipExtraction: newConfig.jobs.enableAutoCcipExtraction,
			enableAutoEmbeddingExtraction:
				newConfig.jobs.enableAutoEmbeddingExtraction,
		}),
	);
}

/** The repositories still share a process-wide database. Never let two owners use it. */
const host = process as typeof process & { solidImagerBackendOwner?: symbol };

export function createBackendRuntime() {
	const owner = Symbol("backend");
	let config: ServerConfigService | undefined;
	let prepared = false;
	let worker: JobWorker | undefined;
	let stopSchedule: (() => Promise<void>) | undefined;
	let maintenance: Promise<void> | undefined;
	let controller: AbortController | undefined;
	let closing = false;
	const requests = new Set<Promise<unknown>>();

	async function runRequest<T>(request: (signal: AbortSignal) => Promise<T>) {
		if (!prepared || closing || !controller)
			throw new Error("Backend is not running");
		const pending = request(controller.signal);
		requests.add(pending);
		try {
			return await pending;
		} finally {
			requests.delete(pending);
		}
	}
	let transition = Promise.resolve();

	function acquire() {
		if (closing)
			throw new Error("Backend is closing. Finish close() before restarting.");
		if (host.solidImagerBackendOwner && host.solidImagerBackendOwner !== owner)
			throw new Error("Another backend already owns the database.");
		host.solidImagerBackendOwner = owner;
	}

	function initialize() {
		acquire();
		if (config) return;
		const next = new ServerConfigService();
		try {
			registerServices(next);
			config = next;
		} catch (error) {
			services.reset();
			throw error;
		}
	}

	function startWorker() {
		initialize();
		if (worker) return;
		worker = services.getJobWorker();
		worker.start();
		stopSchedule = startTagDictionarySchedule();
		controller ??= new AbortController();
		maintenance = new MaintenanceService(
			services.getMediaRepository(),
			services.getJobRepository(),
			services.getSourceRepository(),
		)
			.performStartupChecks(controller.signal)
			.catch((err) =>
				logger.error({ err }, "Maintenance startup checks failed"),
			);
	}

	async function shutdown() {
		if (host.solidImagerBackendOwner !== owner) return;
		closing = true;
		controller?.abort();
		await Promise.allSettled(requests);
		pixivSessions.clear();
		// Unblock a watcher that has not emitted ready yet, then drain outstanding work.
		const stopped = await Promise.allSettled([
			worker?.close(),
			stopSchedule?.(),
			FileWatcherManager.stopAll(),
			maintenance,
			config?.close(),
		]);
		const failures = stopped.filter((result) => result.status === "rejected");
		if (failures.length)
			throw new AggregateError(
				failures.map((result): unknown => result.reason),
				"Backend shutdown failed",
			);
		await closeDatabase();
		services.reset();
		invalidateLibraryReads();
		jobBadgeCache.clear();
		sourceMediaCountsCache.clear();
		RealtimeEventBus.clearJobHistory();
		config = undefined;
		prepared = false;
		worker = undefined;
		stopSchedule = undefined;
		controller = undefined;
		maintenance = undefined;
		delete host.solidImagerBackendOwner;
		closing = false;
	}

	function enqueue(action: () => Promise<void>) {
		const next = transition.then(action);
		transition = next.catch(() => {});
		return next;
	}

	function start(background = true) {
		return enqueue(async () => {
			acquire();
			try {
				if (!prepared) {
					await ensurePgliteReady();
					initialize();
					await recoverMediaPublications();
					controller ??= new AbortController();
					prepared = true;
				}
				if (background) startWorker();
			} catch (error) {
				try {
					await shutdown();
				} catch (cleanupError) {
					throw new AggregateError(
						[error, cleanupError],
						"Backend startup and cleanup failed",
					);
				}
				throw error;
			}
		});
	}
	return {
		initialize,
		startWorker,
		start,
		runRequest,
		close: () => enqueue(shutdown),
	};
}

/** Embedded hosts own their signal handlers. Configuration follows the server environment. */
export function createBackend({
	backgroundWorker = true,
	mediaOrigin = "views://mainview",
	headers,
}: {
	backgroundWorker?: boolean;
	mediaOrigin?: string;
	headers?: () => Headers;
} = {}) {
	const runtime = createBackendRuntime();
	return {
		start: () => runtime.start(backgroundWorker),
		close: runtime.close,
		client: createLocalClient(runtime.runRequest, mediaOrigin, headers),
	};
}
