import "../../ark.config";
import { type } from "arktype";
import { isoDatetimeSchema, uuidSchema } from "../shared/primitives";

/** Run identifier containing one or two slash-separated safe path segments. */
export const clusteringRunIdSchema = type.string
	.atMostLength(160)
	.matching(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)?$/);

const namedCharacterSchema = type({
	id: uuidSchema,
	name: "string",
});

/** Shared file schemas used by the CLI writer and the read-only review store. */
export const clusteringSnapshotMediaSchema = type({
	embedding_id: uuidSchema,
	media_id: uuidSchema,
	source_id: uuidSchema,
	file_name: "string",
	extracted_at: "string",
	modified_at: "string",
	characters: namedCharacterSchema.array(),
});
/** Media-to-cluster assignment; cluster ID -1 denotes noise and membership strength is 0–1. */
export const clusteringAssignmentSchema = type({
	mediaId: uuidSchema,
	embeddingId: uuidSchema,
	extractedAt: "string",
	clusterId: "-1 <= number.integer <= 9007199254740991",
	membershipStrength: "0 <= number <= 1",
});

/** Summary and parameters of a completed clustering run. */
export const clusteringRunSummarySchema = type({
	id: clusteringRunIdSchema,
	name: "string",
	completedAt: isoDatetimeSchema,
	implementation: "string",
	points: "0 <= number.integer <= 9007199254740991",
	clusters: "0 <= number.integer <= 9007199254740991",
	clustered: "0 <= number.integer <= 9007199254740991",
	noise: "0 <= number.integer <= 9007199254740991",
	cohortId: "string",
	soloOnly: "boolean",
	parameters: {
		neighbors: "1 <= number.integer <= 9007199254740991",
		minClusterSize: "2 <= number.integer <= 9007199254740991",
		minSamples: "1 <= number.integer <= 9007199254740991",
		selectionMethod: "'eom' | 'leaf'",
	},
});

/** Media assignment with optional comparison-run cluster for review. */
export const clusteringReviewMediaSchema = type({
	id: uuidSchema,
	mediaSourceId: uuidSchema,
	fileName: "string",
	modifiedAt: "string",
	characters: namedCharacterSchema.array(),
	clusterId: "-1 <= number.integer <= 9007199254740991",
	membershipStrength: "0 <= number <= 1",
	comparisonClusterId: "-1 <= number.integer <= 9007199254740991 | null",
});

const clusteringComparisonSchema = type({
	clusters: "0 <= number.integer <= 9007199254740991",
	noise: "0 <= number.integer <= 9007199254740991",
	missing: "0 <= number.integer <= 9007199254740991",
});

const countedNamedCharacterSchema = namedCharacterSchema.merge({
	count: "1 <= number.integer <= 9007199254740991",
});

/** Cluster statistics, character labels, previews and optional comparison. */
export const clusteringGroupSchema = type({
	id: "0 <= number.integer <= 9007199254740991",
	size: "1 <= number.integer <= 9007199254740991",
	meanStrength: "0 <= number <= 1",
	minimumStrength: "0 <= number <= 1",
	characters: countedNamedCharacterSchema.array(),
	labelKinds: "0 <= number.integer <= 9007199254740991",
	previews: clusteringReviewMediaSchema.array(),
	comparison: clusteringComparisonSchema.or("null"),
});

const pageInput = type({
	runId: clusteringRunIdSchema,
	"comparisonRunId?": clusteringRunIdSchema,
	query: "string <= 200 = ''",
	offset: "0 <= number.integer <= 9007199254740991 = 0",
	limit: "1 <= number.integer <= 60 = 24",
});
/** Paginated cluster review request with selectable sort order. */
export const clusteringGroupsRequestSchema = pageInput.merge({
	sort: "'size' | 'mixed' | 'weak' = 'size'",
});
/** Paginated media review for a cluster; cluster ID -1 selects noise. */
export const clusteringMediaRequestSchema = pageInput.merge({
	clusterId: "-1 <= number.integer <= 9007199254740991",
	order: "'weak' | 'strong' | 'name' = 'weak'",
});
export const clusteringGroupsResponseSchema = type({
	groups: clusteringGroupSchema.array(),
	total: "0 <= number.integer <= 9007199254740991",
});
export const clusteringMediaResponseSchema = type({
	media: clusteringReviewMediaSchema.array(),
	total: "0 <= number.integer <= 9007199254740991",
});

export type ClusteringRunSummary = typeof clusteringRunSummarySchema.infer;
export type ClusteringReviewMedia = typeof clusteringReviewMediaSchema.infer;
export type ClusteringGroup = typeof clusteringGroupSchema.infer;
export type ClusteringSnapshotMedia =
	typeof clusteringSnapshotMediaSchema.infer;
export type ClusteringAssignment = typeof clusteringAssignmentSchema.infer;
export type ClusteringGroupsRequest =
	typeof clusteringGroupsRequestSchema.infer;
export type ClusteringMediaRequest = typeof clusteringMediaRequestSchema.infer;
export type ClusteringGroupsResponse =
	typeof clusteringGroupsResponseSchema.infer;
export type ClusteringMediaResponse =
	typeof clusteringMediaResponseSchema.infer;
