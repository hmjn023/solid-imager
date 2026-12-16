import { z } from "zod";
import { mediaTypeSchema } from "../media/schemas";

const version = z.number().int().positive();
const ai = {
	model: z.string().min(1),
	modelRevision: z.string().min(1),
	provider: z.string().min(1),
	device: z.string().nullable(),
};
export const mediaTaskSchema = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("metadata"),
		schemaVersion: version,
		positiveNodeTypes: z.array(z.string()),
		negativeKeywords: z.array(z.string()),
		negativeTags: z.array(z.string()),
	}),
	z.strictObject({
		kind: z.literal("thumbnail"),
		schemaVersion: version,
		directory: z.string().min(1),
		size: version,
		quality: z.number().int().min(1).max(100),
	}),
	z.strictObject({
		kind: z.literal("tagging"),
		schemaVersion: version,
		...ai,
		threshold: z.number().min(0).max(1).nullable(),
	}),
	z.strictObject({
		kind: z.literal("ccip"),
		schemaVersion: version,
		...ai,
		embeddingVersion: version,
		dimensions: version,
	}),
]);
export type MediaTask = z.infer<typeof mediaTaskSchema>;
export type MediaTaskKind = MediaTask["kind"];

export const mediaTaskInputSchema = z.strictObject({
	mediaId: z.uuid(),
	sourceId: z.uuid(),
	sourcePath: z.string().min(1),
	filePath: z.string().min(1),
	mediaType: mediaTypeSchema,
	fileSize: z.number().int().nonnegative().nullable(),
	modifiedAtEpoch: z.string().min(1),
	task: mediaTaskSchema,
});
export type MediaTaskInput = z.infer<typeof mediaTaskInputSchema>;

// Strict, fixed-shape Zod objects emit keys in schema order, including nested task fields.
// Preserve array order: a different evaluation order can change extraction results.
export function serializeMediaTaskInput(input: MediaTaskInput) {
	return JSON.stringify(mediaTaskInputSchema.parse(input));
}

export const mediaProcessingStateSchema = z.object({
	input: mediaTaskInputSchema,
	ticketId: z.uuid().nullable(),
	status: z.enum(["pending", "in_progress", "ready", "failed", "unverified"]),
	requestedRevision: z.string().min(1),
	completedRevision: z.string().min(1).nullable(),
	claimToken: z.uuid().nullable(),
	claimedAt: z.date().nullable(),
	heartbeatAt: z.date().nullable(),
	leaseExpiresAt: z.date().nullable(),
	attemptCount: z.number().int().nonnegative(),
	availableAt: z.date().nullable(),
	lastError: z.string().nullable(),
	updatedAt: z.date(),
});
export type MediaProcessingState = z.infer<typeof mediaProcessingStateSchema>;
export const mediaProcessingClaimSchema = mediaProcessingStateSchema.extend({
	status: z.literal("in_progress"),
	claimToken: z.uuid(),
	claimedAt: z.date(),
	heartbeatAt: z.date(),
	leaseExpiresAt: z.date(),
});
export type MediaProcessingClaim = z.infer<typeof mediaProcessingClaimSchema>;

const kindSchema = z.enum([
	"metadata",
	"thumbnail",
	"tagging",
	"ccip",
	"gemma2",
]);
export const processingListSchema = z.object({
	status: mediaProcessingStateSchema.shape.status.optional(),
	kind: kindSchema.optional(),
	regions: z.boolean().optional(),
	mediaId: z.uuid().optional(),
	offset: z.number().int().nonnegative().default(0),
});
export const processingTargetSchema = z.object({
	mediaId: z.uuid(),
	kind: kindSchema,
	regionId: z.uuid().optional(),
	revision: z.string().regex(/^[a-f0-9]{64}$/),
});
const attentionCounts = z.object({
	failed: z.int().nonnegative(),
	unverified: z.int().nonnegative(),
});
export const processingSummarySchema = z.object({
	media: attentionCounts,
	regions: attentionCounts,
});
export const processingPageSchema = z.object({
	items: z.array(
		processingTargetSchema.extend({
			fileName: z.string(),
			status: mediaProcessingStateSchema.shape.status,
			attemptCount: z.number().int(),
			availableAt: z.coerce.date().nullable(),
			updatedAt: z.coerce.date(),
			ticketId: z.uuid().nullable(),
			failure: z
				.enum(["cancelled", "expired", "changed", "processing"])
				.nullable(),
		}),
	),
	hasMore: z.boolean(),
});
export type ProcessingPage = z.infer<typeof processingPageSchema>;
export type ProcessingTarget = z.infer<typeof processingTargetSchema>;
export type ProcessingList = z.infer<typeof processingListSchema>;

export const regionVectorKindSchema = z.enum(["ccip", "gemma2"]);
export type RegionVectorKind = z.infer<typeof regionVectorKindSchema>;
export const regionVectorInputSchema = z.strictObject({
	regionId: z.uuid(),
	mediaId: z.uuid(),
	sourceId: z.uuid(),
	sourceRevision: z.string().min(1),
	revision: version,
	box: z.tuple([z.number(), z.number(), z.number(), z.number()]),
	kind: regionVectorKindSchema,
	...ai,
	embeddingVersion: version,
	rendererVersion: version,
	transparent: z.literal(false),
});
export type RegionVectorInput = z.infer<typeof regionVectorInputSchema>;
export const regionClaimSchema = mediaProcessingClaimSchema
	.omit({ ticketId: true })
	.extend({ input: regionVectorInputSchema });
export type RegionClaim = z.infer<typeof regionClaimSchema>;
