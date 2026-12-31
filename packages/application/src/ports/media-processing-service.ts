import type { Transaction } from "@solid-imager/core/ports";
import type { Media, MediaMetadataContext } from "@solid-imager/core/media";
import type { ImportWorkOwner } from "@solid-imager/core/jobs";

/** Registers media and requests processing. */
export interface IMediaProcessingService {
	registerAndProcess(
		mediaSourceId: string,
		relativePath: string,
		contextMetadata?: Partial<MediaMetadataContext>,
		owner?: ImportWorkOwner,
	): Promise<Media>;

	addContextMetadataToExistingMedia(
		mediaId: string,
		context: Partial<MediaMetadataContext>,
		tx?: Transaction,
	): Promise<void>;
}
