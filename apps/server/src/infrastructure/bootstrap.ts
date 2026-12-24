import "@solid-imager/core/ark-config";
import { processMediaTicket } from "./jobs/media-tickets";
import { requestMediaProcessing, mediaTasks } from "./jobs/media-tasks";
import { RustAiClient } from "~/infrastructure/ai/rust-ai-client";
import { closePgliteDatabase } from "~/infrastructure/db";
import { DrizzleTransactionManager } from "~/infrastructure/db/transaction-manager";
import { RealtimeEventBus } from "~/infrastructure/events/realtime-event-bus";
import { NodeFileSystem } from "~/infrastructure/file-system/node-file-system";
import { updateDownloadRateLimitConfig } from "~/infrastructure/jobs/download-rate-limiter";
import { JobWorker } from "~/infrastructure/jobs/job-worker";
import {
	generateThumbnail,
	processThumbnailGenerationJob,
} from "~/infrastructure/jobs/thumbnails";
import { logger, updateLogLevel } from "~/infrastructure/logger";
import { ImageProcessor } from "~/infrastructure/processing/image-processor";
import {
	AuthorRepository,
	DrizzleCharacterRepository,
	IpRepository,
	JobRepository,
	MediaRepository,
	ProjectRepository,
	DrizzleSourceRepository as ActualSourceRepo,
	TagRepository,
} from "~/infrastructure/db/repositories";
import { services } from "~/infrastructure/service-registry";
import { configureCcipVectorService } from "~/infrastructure/services/ccip-vector-service";
import { createCharacterService } from "@solid-imager/application/characters";
import {
	configureThumbnailJobHandlers,
	processJob,
} from "~/infrastructure/services/job-dispatch-service";
import { MaintenanceService } from "~/infrastructure/services/maintenance-service";
import { createMediaProcessingService } from "@solid-imager/application/media-processing";
import { ServerConfigService } from "~/infrastructure/services/server-config-service";
import { startTagDictionarySchedule } from "~/infrastructure/services/tag-dictionary-service";
import { ServerMediaStorage } from "~/infrastructure/storage/server-media-storage";

import { ensurePgliteReady } from "~/infrastructure/db";
import { recoverMediaPublications } from "./services/recover-media-publications";

export async function prepareServer() {
	await ensurePgliteReady();
	initServices();
	await recoverMediaPublications();
}

export let isBootstrapped = false;
export let isWorkerStarted = false;

/**
 * Initializes all services and repositories.
 * This should be called early in the server-side lifecycle (including SSR).
 */
export function initServices() {
	if (isBootstrapped) {
		return;
	}
	logger.info("[Bootstrap] Initializing server services...");
	configureCcipVectorService(logger);
	isBootstrapped = true;

	// Initialize and load configuration
	const configService = new ServerConfigService();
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

/**
 * Starts background worker and maintenance tasks.
 * This should only be called once in the main server process, never during SSR request processing.
 */
export function startBackgroundWorker() {
	if (isWorkerStarted) {
		return;
	}
	isWorkerStarted = true;

	initServices(); // Ensure services are initialized

	const jobWorker = services.getJobWorker();
	const jobRepo = services.getJobRepository();

	// Singleton management for JobWorker to prevent duplicates during HMR
	const globalAny = globalThis as typeof globalThis & {
		__JOB_WORKER__?: JobWorker;
		__STOP_TAG_DICTIONARY_SCHEDULE__?: () => void;
		__BOOTSTRAP_CLEANUP_REGISTERED__?: boolean;
	};
	if (globalAny.__JOB_WORKER__) {
		globalAny.__JOB_WORKER__.stop();
	}

	globalAny.__JOB_WORKER__ = jobWorker;
	jobWorker.start();
	globalAny.__STOP_TAG_DICTIONARY_SCHEDULE__?.();
	globalAny.__STOP_TAG_DICTIONARY_SCHEDULE__ = startTagDictionarySchedule();

	// Initialize MaintenanceService and perform startup checks (background)
	const maintenanceService = new MaintenanceService(
		services.getMediaRepository(),
		jobRepo,
		services.getSourceRepository(),
	);

	maintenanceService.performStartupChecks().catch((err) => {
		logger.error({ err }, "Maintenance startup checks failed");
	});

	// Cleanup on process exit
	if (!globalAny.__BOOTSTRAP_CLEANUP_REGISTERED__) {
		let stopping = false;
		const cleanup = () => {
			if (stopping) return;
			stopping = true;
			globalAny.__STOP_TAG_DICTIONARY_SCHEDULE__?.();
			globalAny.__JOB_WORKER__?.stop();
			void closePgliteDatabase().then(
				() => process.exit(0),
				(err: unknown) => {
					logger.error({ err }, "Failed to close the PGlite database");
					process.exit(1);
				},
			);
		};

		process.on("SIGINT", cleanup);
		process.on("SIGTERM", cleanup);

		globalAny.__BOOTSTRAP_CLEANUP_REGISTERED__ = true;
	}
}
