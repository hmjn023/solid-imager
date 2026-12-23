import * as ark from "../../validation";
import { mediaTypeSchema } from "../media/schemas";

const version = ark.number().int().positive();
const ai = {
	model: ark.string().min(1),
	modelRevision: ark.string().min(1),
	provider: ark.string().min(1),
	device: ark.string().nullable(),
};
export const mediaTaskSchema = ark.discriminatedUnion("kind", [
	ark.strictObject({
		kind: ark.literal("metadata"),
		schemaVersion: version,
		positiveNodeTypes: ark.array(ark.string()),
		negativeKeywords: ark.array(ark.string()),
		negativeTags: ark.array(ark.string()),
	}),
	ark.strictObject({
		kind: ark.literal("thumbnail"),
		schemaVersion: version,
		directory: ark.string().min(1),
		size: version,
		quality: ark.number().int().min(1).max(100),
	}),
	ark.strictObject({
		kind: ark.literal("tagging"),
		schemaVersion: version,
		...ai,
		threshold: ark.number().min(0).max(1).nullable(),
	}),
	ark.strictObject({
		kind: ark.literal("ccip"),
		schemaVersion: version,
		...ai,
		embeddingVersion: version,
		dimensions: version,
	}),
]);
export type MediaTask = ark.Output<typeof mediaTaskSchema>;
export type MediaTaskKind = MediaTask["kind"];

export const mediaTaskInputSchema = ark.strictObject({
	mediaId: ark.uuid(),
	sourceId: ark.uuid(),
	sourcePath: ark.string().min(1),
	filePath: ark.string().min(1),
	mediaType: mediaTypeSchema,
	fileSize: ark.number().int().nonnegative().nullable(),
	modifiedAtEpoch: ark.string().min(1),
	task: mediaTaskSchema,
});
export type MediaTaskInput = ark.Output<typeof mediaTaskInputSchema>;

// Strict, fixed-shape ArkType objects emit keys in schema order, including nested task fields.
// Preserve array order: a different evaluation order can change extraction results.
export function serializeMediaTaskInput(input: MediaTaskInput) {
	return JSON.stringify(mediaTaskInputSchema.parse(input));
}

export const mediaProcessingStateSchema = ark.object({
	input: mediaTaskInputSchema,
	ticketId: ark.uuid().nullable(),
	status: ark.enum(["pending", "in_progress", "ready", "failed", "unverified"]),
	requestedRevision: ark.string().min(1),
	completedRevision: ark.string().min(1).nullable(),
	claimToken: ark.uuid().nullable(),
	claimedAt: ark.date().nullable(),
	heartbeatAt: ark.date().nullable(),
	leaseExpiresAt: ark.date().nullable(),
	attemptCount: ark.number().int().nonnegative(),
	availableAt: ark.date().nullable(),
	lastError: ark.string().nullable(),
	updatedAt: ark.date(),
});
export type MediaProcessingState = ark.Output<
	typeof mediaProcessingStateSchema
>;
export const mediaProcessingClaimSchema = mediaProcessingStateSchema.extend({
	status: ark.literal("in_progress"),
	claimToken: ark.uuid(),
	claimedAt: ark.date(),
	heartbeatAt: ark.date(),
	leaseExpiresAt: ark.date(),
});
export type MediaProcessingClaim = ark.Output<
	typeof mediaProcessingClaimSchema
>;

const kindSchema = ark.enum([
	"metadata",
	"thumbnail",
	"tagging",
	"ccip",
	"gemma2",
]);
export const processingListSchema = ark.object({
	status: mediaProcessingStateSchema.shape.status.optional(),
	kind: kindSchema.optional(),
	regions: ark.boolean().optional(),
	mediaId: ark.uuid().optional(),
	offset: ark.number().int().nonnegative().default(0),
});
export const processingTargetSchema = ark.object({
	mediaId: ark.uuid(),
	kind: kindSchema,
	regionId: ark.uuid().optional(),
	revision: ark.string().regex(/^[a-f0-9]{64}$/),
});
const attentionCounts = ark.object({
	failed: ark.int().nonnegative(),
	unverified: ark.int().nonnegative(),
});
export const processingSummarySchema = ark.object({
	media: attentionCounts,
	regions: attentionCounts,
});
export const processingPageSchema = ark.object({
	items: ark.array(
		processingTargetSchema.extend({
			fileName: ark.string(),
			status: mediaProcessingStateSchema.shape.status,
			attemptCount: ark.number().int(),
			availableAt: ark.coerce.date().nullable(),
			updatedAt: ark.coerce.date(),
			ticketId: ark.uuid().nullable(),
			failure: ark
				.enum(["cancelled", "expired", "changed", "processing"])
				.nullable(),
		}),
	),
	hasMore: ark.boolean(),
});
export type ProcessingPage = ark.Output<typeof processingPageSchema>;
export type ProcessingTarget = ark.Output<typeof processingTargetSchema>;
export type ProcessingList = ark.Output<typeof processingListSchema>;

export const regionVectorKindSchema = ark.enum(["ccip", "gemma2"]);
export type RegionVectorKind = ark.Output<typeof regionVectorKindSchema>;
export const regionVectorInputSchema = ark.strictObject({
	regionId: ark.uuid(),
	mediaId: ark.uuid(),
	sourceId: ark.uuid(),
	sourceRevision: ark.string().min(1),
	revision: version,
	box: ark.tuple([ark.number(), ark.number(), ark.number(), ark.number()]),
	kind: regionVectorKindSchema,
	...ai,
	embeddingVersion: version,
	rendererVersion: version,
	transparent: ark.literal(false),
});
export type RegionVectorInput = ark.Output<typeof regionVectorInputSchema>;
export const regionClaimSchema = mediaProcessingClaimSchema
	.omit({ ticketId: true })
	.extend({ input: regionVectorInputSchema });
export type RegionClaim = ark.Output<typeof regionClaimSchema>;
