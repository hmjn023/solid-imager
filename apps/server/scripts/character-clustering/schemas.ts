import "@solid-imager/core/ark-config";
import { type } from "arktype";
import { hasNoOwnProto } from "@solid-imager/core/primitives";
import {
	clusteringSnapshotMediaSchema,
	clusteringAssignmentSchema,
} from "@solid-imager/core/characters";

export const optionsSchema = type({
	"neighbors?": "1 <= number.integer <= 9007199254740991",
	minClusterSize: "2 <= number.integer <= 9007199254740991 = 5",
	minSamples: "1 <= number.integer <= 9007199254740991 = 3",
	selectionMethod: "'eom' | 'leaf' = 'leaf'",
});

export const graphManifestSchema = type({
	"+": "ignore",
	formatVersion: "1",
	status: "'extracting' | 'failed' | 'complete'",
	metric: "'cosine'",
	model: "string",
	embeddingVersion: "number.integer & number.safe",
	points: "2 <= number.integer <= 9007199254740991",
	neighbors: "1 <= number.integer <= 9007199254740991",
	checksums: {
		"media.jsonl": "string",
		"indices.npy": "string",
		"distances.npy": "string",
	},
}).narrow(hasNoOwnProto);

export const mediaRecordSchema = clusteringSnapshotMediaSchema;
export type MediaRecord = typeof mediaRecordSchema.infer;

export const assignmentSchema = clusteringAssignmentSchema;

export type ClusteringOptions = typeof optionsSchema.infer;
