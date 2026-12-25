import "../../ark.config";
import { type } from "arktype";

/** Sort keys supported by media collections and saved search presets. */
export const mediaSortSchema = type(
	"'date' | 'modifiedAt' | 'indexedAt' | 'name' | 'size' | 'resolution' | 'rating' | 'viewCount'",
);
export type MediaSort = typeof mediaSortSchema.infer;
