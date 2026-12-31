/**
 * MediaProcessingService - Thin proxy wrapping the extracted implementation
 */

import type { Transaction } from "@solid-imager/core/ports";
import type { MediaMetadataContext } from "@solid-imager/core/media";
import type { ImportWorkOwner } from "@solid-imager/core/jobs";
import { services } from "../service-registry";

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

	addContextMetadataToExistingMedia: async (
		mediaId: string,
		context: Partial<MediaMetadataContext>,
		tx?: Transaction,
	) => {
		return services
			.getMediaProcessingService()
			.addContextMetadataToExistingMedia(mediaId, context, tx);
	},
};
