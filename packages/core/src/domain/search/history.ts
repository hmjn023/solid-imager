import * as ark from "../../validation";
import { searchStateSchema } from "./schema";

/**
 * The part of the search state that determines a result query.
 *
 * Pagination, scroll position, and the selected user preset are local UI
 * concerns. Keeping them out of the snapshot makes the same search reusable
 * across different list surfaces and prevents scrolling from creating a new
 * search history item.
 */
export const searchSnapshotStateSchema = searchStateSchema.omit({
	activePresetId: true,
	offset: true,
	scrollY: true,
});

export type SearchSnapshotState = ark.Output<typeof searchSnapshotStateSchema>;

export const searchSnapshotVersionSchema = ark.literal(1);

export const searchSnapshotSchema = ark.object({
	id: ark.uuid(),
	version: searchSnapshotVersionSchema,
	fingerprint: ark.string().min(1),
	state: searchSnapshotStateSchema,
	createdAt: ark.coerce.date(),
});

export type SearchSnapshot = ark.Output<typeof searchSnapshotSchema>;

/**
 * Explicitly public search state returned by the history API.
 *
 * Keep this list separate from the persistence schema so adding an internal
 * snapshot field cannot implicitly expose it to clients.
 */
export const safeSearchSnapshotStateSchema = searchSnapshotStateSchema.pick({
	mode: true,
	searchQuery: true,
	selectedTags: true,
	excludeTags: true,
	tagMode: true,
	selectedSource: true,
	selectedProjects: true,
	selectedIps: true,
	selectedCharacters: true,
	selectedAuthors: true,
	advancedCondition: true,
	similarityAnchorMediaId: true,
	similarityAnchorRegionId: true,
	similarityTopK: true,
	similarityModel: true,
	similarityScope: true,
	semanticQuery: true,
	limit: true,
	sortBy: true,
	sortOrder: true,
});

export type SafeSearchSnapshotState = ark.Output<
	typeof safeSearchSnapshotStateSchema
>;

export const safeSearchSnapshotSchema = ark.object({
	id: ark.uuid(),
	version: searchSnapshotVersionSchema,
	state: safeSearchSnapshotStateSchema,
});

export type SafeSearchSnapshot = ark.Output<typeof safeSearchSnapshotSchema>;

export const captureSearchSnapshotRequestSchema = ark.object({
	state: searchSnapshotStateSchema,
});

export type CaptureSearchSnapshotRequest = ark.Output<
	typeof captureSearchSnapshotRequestSchema
>;

export const captureSearchSnapshotResponseSchema = ark.object({
	id: ark.uuid(),
});

export type CaptureSearchSnapshotResponse = ark.Output<
	typeof captureSearchSnapshotResponseSchema
>;

export const getSearchSnapshotRequestSchema = ark.object({
	id: ark.uuid(),
});

export type GetSearchSnapshotRequest = ark.Output<
	typeof getSearchSnapshotRequestSchema
>;
