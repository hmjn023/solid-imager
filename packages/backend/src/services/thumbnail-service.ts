import { createThumbnailService } from "@solid-imager/application/thumbnails";
import {
	generateThumbnailsForSource,
	getSourceCacheDir,
} from "../jobs/thumbnails";
import { services } from "../service-registry";

export const ThumbnailService = createThumbnailService({
	generateThumbnailsForSource,
	removeSourceCache: (sourceId) =>
		services
			.getFileSystem()
			.rm(getSourceCacheDir(sourceId), { recursive: true, force: true }),
});
