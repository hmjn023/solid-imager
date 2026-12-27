import { createMediaDeletionEffects } from "@solid-imager/application/media";
import { RealtimeEventBus } from "../events/realtime-event-bus";
import { deleteThumbnail } from "../jobs/thumbnails";
import { logger } from "../logger";
import { services } from "../service-registry";

export const mediaDeletionEffects = createMediaDeletionEffects({
	storage: {
		deleteFile: (basePath, filePath) =>
			services.getMediaStorage().deleteFile(basePath, filePath),
	},
	thumbnails: { deleteThumbnail },
	events: RealtimeEventBus,
	logger,
});
