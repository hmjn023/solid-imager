import "../../ark.config";
import { type } from "arktype";
import { coercedDateSchema } from "../shared/primitives";
import { searchStateSchema } from "./schema";

/**
 * The part of the search state that determines a result query.
 *
 * Pagination, scroll position, and the selected user preset are local UI
 * concerns. Keeping them out of the snapshot makes the same search reusable
 * across different list surfaces and prevents scrolling from creating a new
 * search history item.
 */
export const searchSnapshotStateSchema = searchStateSchema.omit(
	"activePresetId",
	"offset",
	"scrollY",
);

export type SearchSnapshotState = typeof searchSnapshotStateSchema.infer;

export const searchSnapshotVersionSchema = type("1");

export const searchSnapshotSchema = type({
	id: "string.uuid",
	version: searchSnapshotVersionSchema,
	fingerprint: "string >= 1",
	state: searchSnapshotStateSchema,
	createdAt: coercedDateSchema,
});

export type SearchSnapshot = typeof searchSnapshotSchema.infer;

/**
 * Explicitly public search state returned by the history API.
 *
 * Keep this list separate from the persistence schema so adding an internal
 * snapshot field cannot implicitly expose it to clients.
 */
export const safeSearchSnapshotStateSchema = searchSnapshotStateSchema.pick(
	"mode",
	"searchQuery",
	"selectedTags",
	"excludeTags",
	"tagMode",
	"selectedSource",
	"selectedProjects",
	"selectedIps",
	"selectedCharacters",
	"selectedAuthors",
	"advancedCondition",
	"similarityAnchorMediaId",
	"similarityAnchorRegionId",
	"similarityTopK",
	"similarityModel",
	"similarityScope",
	"semanticQuery",
	"limit",
	"sortBy",
	"sortOrder",
);

export type SafeSearchSnapshotState =
	typeof safeSearchSnapshotStateSchema.infer;

export const safeSearchSnapshotSchema = type({
	id: "string.uuid",
	version: searchSnapshotVersionSchema,
	state: safeSearchSnapshotStateSchema,
});

export type SafeSearchSnapshot = typeof safeSearchSnapshotSchema.infer;

export const captureSearchSnapshotRequestSchema = type({
	state: searchSnapshotStateSchema,
});

export type CaptureSearchSnapshotRequest =
	typeof captureSearchSnapshotRequestSchema.infer;

export const captureSearchSnapshotResponseSchema = type({
	id: "string.uuid",
});

export type CaptureSearchSnapshotResponse =
	typeof captureSearchSnapshotResponseSchema.infer;

export const getSearchSnapshotRequestSchema = type({
	id: "string.uuid",
});

export type GetSearchSnapshotRequest =
	typeof getSearchSnapshotRequestSchema.infer;
