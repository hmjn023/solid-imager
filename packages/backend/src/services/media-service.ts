import {
	createMediaService,
	type IMediaService,
} from "@solid-imager/application/media";
import { DrizzleTransactionManager } from "../db/transaction-manager";
import { eq } from "drizzle-orm";
import { generationArtifacts } from "@solid-imager/db/schema";
import { getExecutor } from "../db/executor";
import { RealtimeEventBus } from "../events/realtime-event-bus";
import { logger } from "../logger";
import { services } from "../service-registry";
import { mediaDeletionEffects } from "./media-deletion-effects";
import { executeDeferredActions } from "./job-dispatch-service";

// Defer construction until the service registry is initialized.
let mediaService: IMediaService | undefined;
let boundMethods = new Map<PropertyKey, unknown>();

export const resetMediaService = () => {
	mediaService = undefined;
	boundMethods = new Map<PropertyKey, unknown>();
};

function getMediaService(): IMediaService {
	return (mediaService ??= createMediaService({
		mediaRepository: services.getMediaRepository(),
		sourceRepository: services.getSourceRepository(),
		tagRepository: services.getTagRepository(),
		jobRepository: services.getJobRepository(),
		ensureMetadata: services.getJobRepository().requestMediaProcessing
			? async (sourceId, mediaId, explicit) => {
					const { ensureMediaOutput } = await import("../jobs/media-tasks");
					await ensureMediaOutput(sourceId, mediaId, "metadata", explicit);
				}
			: undefined,
		authorRepository: services.getAuthorRepository(),
		projectRepository: services.getProjectRepository(),
		characterRepository: services.getCharacterRepository(),
		ipRepository: services.getIpRepository(),
		storage: services.getMediaStorage(),
		imageProcessor: services.getImageProcessor(),
		transactionManager: DrizzleTransactionManager,
		eventPublisher: RealtimeEventBus,
		mediaDeletionEffects,
		logger,
		deferredActionExecutor: { execute: executeDeferredActions },
		async moveGenerationHistory(sourceId, targetId, tx) {
			await getExecutor(tx)
				.update(generationArtifacts)
				.set({ mediaId: targetId })
				.where(eq(generationArtifacts.mediaId, sourceId));
		},
		async copyMediaRegions(sourceId, targetId, tx) {
			const { copyMediaRegions } = await import("./region-transfer");
			await copyMediaRegions(sourceId, targetId, tx);
		},
		mediaContextProcessor: {
			addContextMetadataToExistingMedia(mediaId, context, tx) {
				return services
					.getMediaProcessingService()
					.addContextMetadataToExistingMedia(mediaId, context, tx);
			},
		},
	}));
}

export const MediaService = new Proxy({} as IMediaService, {
	get(_target, prop) {
		const cached = boundMethods.get(prop);
		if (cached !== undefined) return cached;
		const service = getMediaService();
		const value = service[prop as keyof IMediaService];
		const resolved = typeof value === "function" ? value.bind(service) : value;
		if (resolved !== undefined) boundMethods.set(prop, resolved);
		return resolved;
	},
});
