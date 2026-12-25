import "../../ark.config";
import { type } from "arktype";
import { mediaTypeSchema } from "../media/schemas";
import {
	coercedDateSchema,
	nullableCoercedDateSchema,
	nullableStrictDateSchema,
	strictDateSchema,
} from "../shared/primitives";

const version = "1 <= number.integer <= 9007199254740991" as const;
const ai = {
	model: "string >= 1",
	modelRevision: "string >= 1",
	provider: "string >= 1",
	device: "string | null",
} as const;

export const mediaTaskSchema = type({
	"+": "reject",
	kind: "'metadata'",
	schemaVersion: version,
	positiveNodeTypes: "string[]",
	negativeKeywords: "string[]",
	negativeTags: "string[]",
})
	.or({
		"+": "reject",
		kind: "'thumbnail'",
		schemaVersion: version,
		directory: "string >= 1",
		size: version,
		quality: "1 <= number.integer <= 100",
	})
	.or({
		"+": "reject",
		kind: "'tagging'",
		schemaVersion: version,
		...ai,
		threshold: "0 <= number <= 1 | null",
	})
	.or({
		"+": "reject",
		kind: "'ccip'",
		schemaVersion: version,
		...ai,
		embeddingVersion: version,
		dimensions: version,
	});
export type MediaTask = typeof mediaTaskSchema.infer;
export type MediaTaskKind = MediaTask["kind"];

export const mediaTaskInputSchema = type({
	"+": "reject",
	mediaId: "string.uuid",
	sourceId: "string.uuid",
	sourcePath: "string >= 1",
	filePath: "string >= 1",
	mediaType: mediaTypeSchema,
	fileSize: "0 <= number.integer <= 9007199254740991 | null",
	modifiedAtEpoch: "string >= 1",
	task: mediaTaskSchema,
});
export type MediaTaskInput = typeof mediaTaskInputSchema.infer;

function canonicalizeMediaTask(task: MediaTask): MediaTask {
	switch (task.kind) {
		case "metadata":
			return {
				kind: task.kind,
				schemaVersion: task.schemaVersion,
				positiveNodeTypes: task.positiveNodeTypes,
				negativeKeywords: task.negativeKeywords,
				negativeTags: task.negativeTags,
			};
		case "thumbnail":
			return {
				kind: task.kind,
				schemaVersion: task.schemaVersion,
				directory: task.directory,
				size: task.size,
				quality: task.quality,
			};
		case "tagging":
			return {
				kind: task.kind,
				schemaVersion: task.schemaVersion,
				model: task.model,
				modelRevision: task.modelRevision,
				provider: task.provider,
				device: task.device,
				threshold: task.threshold,
			};
		case "ccip":
			return {
				kind: task.kind,
				schemaVersion: task.schemaVersion,
				model: task.model,
				modelRevision: task.modelRevision,
				provider: task.provider,
				device: task.device,
				embeddingVersion: task.embeddingVersion,
				dimensions: task.dimensions,
			};
	}
}

// Rebuild validated strict objects in schema declaration order so revision hashes stay deterministic.
// Preserve array order: a different evaluation order can change extraction results.
export function serializeMediaTaskInput(input: MediaTaskInput) {
	const parsed = mediaTaskInputSchema.assert(input);
	return JSON.stringify({
		mediaId: parsed.mediaId,
		sourceId: parsed.sourceId,
		sourcePath: parsed.sourcePath,
		filePath: parsed.filePath,
		mediaType: parsed.mediaType,
		fileSize: parsed.fileSize,
		modifiedAtEpoch: parsed.modifiedAtEpoch,
		task: canonicalizeMediaTask(parsed.task),
	});
}

export const mediaProcessingStatusSchema = type(
	"'pending' | 'in_progress' | 'ready' | 'failed' | 'unverified'",
);

const sharedProcessingFields = {
	requestedRevision: "string >= 1",
	completedRevision: "string >= 1 | null",
	attemptCount: "0 <= number.integer <= 9007199254740991",
	availableAt: nullableStrictDateSchema,
	lastError: "string | null",
	updatedAt: strictDateSchema,
} as const;

const activeClaimFields = {
	...sharedProcessingFields,
	status: "'in_progress'",
	claimToken: "string.uuid",
	claimedAt: strictDateSchema,
	heartbeatAt: strictDateSchema,
	leaseExpiresAt: strictDateSchema,
} as const;

export const mediaProcessingStateSchema = type({
	input: mediaTaskInputSchema,
	ticketId: "string.uuid | null",
	status: mediaProcessingStatusSchema,
	requestedRevision: "string >= 1",
	completedRevision: "string >= 1 | null",
	claimToken: "string.uuid | null",
	claimedAt: nullableStrictDateSchema,
	heartbeatAt: nullableStrictDateSchema,
	leaseExpiresAt: nullableStrictDateSchema,
	attemptCount: "0 <= number.integer <= 9007199254740991",
	availableAt: nullableStrictDateSchema,
	lastError: "string | null",
	updatedAt: strictDateSchema,
});
export type MediaProcessingState = typeof mediaProcessingStateSchema.infer;

export const mediaProcessingClaimSchema = type({
	input: mediaTaskInputSchema,
	ticketId: "string.uuid | null",
	...activeClaimFields,
});
export type MediaProcessingClaim = typeof mediaProcessingClaimSchema.infer;

const kindSchema = type(
	"'metadata' | 'thumbnail' | 'tagging' | 'ccip' | 'gemma2'",
);
export const processingListSchema = type({
	"status?": mediaProcessingStatusSchema,
	"kind?": kindSchema,
	"regions?": "boolean",
	"mediaId?": "string.uuid",
	offset: "0 <= number.integer <= 9007199254740991 = 0",
});
export const processingTargetSchema = type({
	mediaId: "string.uuid",
	kind: kindSchema,
	"regionId?": "string.uuid",
	revision: /^[a-f0-9]{64}$/,
});
const attentionCounts = type({
	failed: "0 <= number.integer <= 9007199254740991",
	unverified: "0 <= number.integer <= 9007199254740991",
});
export const processingSummarySchema = type({
	media: attentionCounts,
	regions: attentionCounts,
});
const processingPageItemSchema = processingTargetSchema.merge({
	fileName: "string",
	status: mediaProcessingStatusSchema,
	attemptCount: "number.integer & number.safe",
	availableAt: nullableCoercedDateSchema,
	updatedAt: coercedDateSchema,
	ticketId: "string.uuid | null",
	failure: "'cancelled' | 'expired' | 'changed' | 'processing' | null",
});
export const processingPageSchema = type({
	items: processingPageItemSchema.array(),
	hasMore: "boolean",
});
export type ProcessingPage = typeof processingPageSchema.infer;
export type ProcessingTarget = typeof processingTargetSchema.infer;
export type ProcessingList = typeof processingListSchema.infer;

export const regionVectorKindSchema = type("'ccip' | 'gemma2'");
export type RegionVectorKind = typeof regionVectorKindSchema.infer;
export const regionVectorInputSchema = type({
	"+": "reject",
	regionId: "string.uuid",
	mediaId: "string.uuid",
	sourceId: "string.uuid",
	sourceRevision: "string >= 1",
	revision: version,
	box: ["number", "number", "number", "number"],
	kind: regionVectorKindSchema,
	...ai,
	embeddingVersion: version,
	rendererVersion: version,
	transparent: "false",
});
export type RegionVectorInput = typeof regionVectorInputSchema.infer;
export const regionClaimSchema = type({
	input: regionVectorInputSchema,
	...activeClaimFields,
});
export type RegionClaim = typeof regionClaimSchema.infer;
