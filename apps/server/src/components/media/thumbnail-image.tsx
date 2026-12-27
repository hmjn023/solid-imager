import { mediaThumbnailPath } from "@solid-imager/core/http";
import { createHttpThumbnailImage } from "@solid-imager/ui/thumbnail-image";
import type { BuildThumbnailUrlArgs } from "@solid-imager/ui/thumbnail-source";

export function buildThumbnailUrl(args: BuildThumbnailUrlArgs): string {
	return mediaThumbnailPath(args.mediaSourceId, args.mediaId, args);
}

export const ThumbnailImage = createHttpThumbnailImage(buildThumbnailUrl);
