import * as ark from "../../validation";

/** Sort keys supported by media collections and saved search presets. */
export const mediaSortSchema = ark.enum([
	"date",
	"modifiedAt",
	"indexedAt",
	"name",
	"size",
	"resolution",
	"rating",
	"viewCount",
]);
export type MediaSort = ark.Output<typeof mediaSortSchema>;
