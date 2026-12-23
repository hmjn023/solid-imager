import * as ark from "../../validation";

/** Run identifier containing one or two slash-separated safe path segments. */
export const clusteringRunIdSchema = ark
	.string()
	.max(160)
	.regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)?$/);
const namedCharacterSchema = ark.object({ id: ark.uuid(), name: ark.string() });

/** Shared file schemas used by the CLI writer and the read-only review store. */
export const clusteringSnapshotMediaSchema = ark.object({
	embedding_id: ark.uuid(),
	media_id: ark.uuid(),
	source_id: ark.uuid(),
	file_name: ark.string(),
	extracted_at: ark.string(),
	modified_at: ark.string(),
	characters: ark.array(namedCharacterSchema),
});
/** Media-to-cluster assignment; cluster ID -1 denotes noise and membership strength is 0–1. */
export const clusteringAssignmentSchema = ark.object({
	mediaId: ark.uuid(),
	embeddingId: ark.uuid(),
	extractedAt: ark.string(),
	clusterId: ark.number().int().min(-1),
	membershipStrength: ark.number().min(0).max(1),
});

/** Summary and parameters of a completed clustering run. */
export const clusteringRunSummarySchema = ark.object({
	id: clusteringRunIdSchema,
	name: ark.string(),
	completedAt: ark.iso.datetime(),
	implementation: ark.string(),
	points: ark.number().int().nonnegative(),
	clusters: ark.number().int().nonnegative(),
	clustered: ark.number().int().nonnegative(),
	noise: ark.number().int().nonnegative(),
	cohortId: ark.string(),
	soloOnly: ark.boolean(),
	parameters: ark.object({
		neighbors: ark.number().int().positive(),
		minClusterSize: ark.number().int().min(2),
		minSamples: ark.number().int().positive(),
		selectionMethod: ark.enum(["eom", "leaf"]),
	}),
});

/** Media assignment with optional comparison-run cluster for review. */
export const clusteringReviewMediaSchema = ark.object({
	id: ark.uuid(),
	mediaSourceId: ark.uuid(),
	fileName: ark.string(),
	modifiedAt: ark.string(),
	characters: ark.array(namedCharacterSchema),
	clusterId: ark.number().int().min(-1),
	membershipStrength: ark.number().min(0).max(1),
	comparisonClusterId: ark.number().int().min(-1).nullable(),
});
/** Cluster statistics, character labels, previews and optional comparison. */
export const clusteringGroupSchema = ark.object({
	id: ark.number().int().nonnegative(),
	size: ark.number().int().positive(),
	meanStrength: ark.number().min(0).max(1),
	minimumStrength: ark.number().min(0).max(1),
	characters: ark.array(
		namedCharacterSchema.extend({ count: ark.number().int().positive() }),
	),
	labelKinds: ark.number().int().nonnegative(),
	previews: ark.array(clusteringReviewMediaSchema),
	comparison: ark
		.object({
			clusters: ark.number().int().nonnegative(),
			noise: ark.number().int().nonnegative(),
			missing: ark.number().int().nonnegative(),
		})
		.nullable(),
});

const pageInput = ark.object({
	runId: clusteringRunIdSchema,
	comparisonRunId: clusteringRunIdSchema.optional(),
	query: ark.string().max(200).default(""),
	offset: ark.number().int().min(0).default(0),
	limit: ark.number().int().min(1).max(60).default(24),
});
/** Paginated cluster review request with selectable sort order. */
export const clusteringGroupsRequestSchema = pageInput.extend({
	sort: ark.enum(["size", "mixed", "weak"]).default("size"),
});
/** Paginated media review for a cluster; cluster ID -1 selects noise. */
export const clusteringMediaRequestSchema = pageInput.extend({
	clusterId: ark.number().int().min(-1),
	order: ark.enum(["weak", "strong", "name"]).default("weak"),
});
export const clusteringGroupsResponseSchema = ark.object({
	groups: ark.array(clusteringGroupSchema),
	total: ark.number().int().nonnegative(),
});
export const clusteringMediaResponseSchema = ark.object({
	media: ark.array(clusteringReviewMediaSchema),
	total: ark.number().int().nonnegative(),
});

export type ClusteringRunSummary = ark.Output<
	typeof clusteringRunSummarySchema
>;
export type ClusteringReviewMedia = ark.Output<
	typeof clusteringReviewMediaSchema
>;
export type ClusteringGroup = ark.Output<typeof clusteringGroupSchema>;
export type ClusteringSnapshotMedia = ark.Output<
	typeof clusteringSnapshotMediaSchema
>;
export type ClusteringAssignment = ark.Output<
	typeof clusteringAssignmentSchema
>;
export type ClusteringGroupsRequest = ark.Output<
	typeof clusteringGroupsRequestSchema
>;
export type ClusteringMediaRequest = ark.Output<
	typeof clusteringMediaRequestSchema
>;
export type ClusteringGroupsResponse = ark.Output<
	typeof clusteringGroupsResponseSchema
>;
export type ClusteringMediaResponse = ark.Output<
	typeof clusteringMediaResponseSchema
>;
