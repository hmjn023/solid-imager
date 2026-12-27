import { createHttpThumbnailImage } from "@solid-imager/ui/thumbnail-image";
import { buildThumbnailUrl } from "~/infrastructure/media/thumbnail-runtime";

export const ThumbnailImage = createHttpThumbnailImage(buildThumbnailUrl);
