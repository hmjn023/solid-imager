/**
 * MediaProcessingService - Thin proxy wrapping the extracted implementation
 */

import type { Transaction } from "@solid-imager/core/ports";
import type { MediaMetadataContext } from "@solid-imager/core/media";
import type { ImportWorkOwner, Job, JobOutput } from "@solid-imager/core/jobs";
import { services } from "~/infrastructure/service-registry";

export const MediaProcessingService = {
	registerAndProcess: async (
		mediaSourceId: string,
		relativePath: string,
		contextMetadata?: Partial<MediaMetadataContext>,
		owner?: ImportWorkOwner,
	) => {
		return services
			.getMediaProcessingService()
			.registerAndProcess(mediaSourceId, relativePath, contextMetadata, owner);
	},

	executeProcessMediaJob: async (job: Job, output?: JobOutput) => {
		return services
			.getMediaProcessingService()
			.executeProcessMediaJob(job, output);
	},

	addContextMetadataToExistingMedia: async (
		mediaId: string,
		context: Partial<MediaMetadataContext>,
		tx?: Transaction,
	) => {
		return services
			.getMediaProcessingService()
			.addContextMetadataToExistingMedia(mediaId, context, tx);
	},

	updateConfig: (config: {
		enableAutoTagging: boolean;
		enableAutoCcipExtraction: boolean;
		enableAutoEmbeddingExtraction?: boolean;
	}) => {
		return services.getMediaProcessingService().updateConfig(config);
	},
};
