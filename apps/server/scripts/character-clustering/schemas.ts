import * as ark from "@solid-imager/core/validation";
import {
	clusteringSnapshotMediaSchema,
	clusteringAssignmentSchema,
} from "@solid-imager/core/characters";

export const optionsSchema = ark.object({
	neighbors: ark.number().int().min(1).optional(),
	minClusterSize: ark.number().int().min(2).default(5),
	minSamples: ark.number().int().min(1).default(3),
	selectionMethod: ark.enum(["eom", "leaf"]).default("leaf"),
});

export const graphManifestSchema = ark
	.object({
		formatVersion: ark.literal(1),
		status: ark.enum(["extracting", "failed", "complete"]),
		metric: ark.literal("cosine"),
		model: ark.string(),
		embeddingVersion: ark.number().int(),
		points: ark.number().int().min(2),
		neighbors: ark.number().int().min(1),
		checksums: ark.object({
			"media.jsonl": ark.string(),
			"indices.npy": ark.string(),
			"distances.npy": ark.string(),
		}),
	})
	.loose();

export const mediaRecordSchema = clusteringSnapshotMediaSchema;
export type MediaRecord = ark.Output<typeof mediaRecordSchema>;

export const assignmentSchema = clusteringAssignmentSchema;

export type ClusteringOptions = ark.Output<typeof optionsSchema>;
