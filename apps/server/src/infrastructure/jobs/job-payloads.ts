import { z } from "zod";
import { startCharacterClusteringSchema } from "@solid-imager/core/characters";
import {
	sourceExportJobPayloadSchema,
	sourceRestoreJobPayloadSchema,
	importBatchContextSchema,
} from "@solid-imager/core/jobs";
import {
	downloadItemSchema,
	uploadMediaRequestSchema,
} from "@solid-imager/core/media";
import { embeddingExtractionPayloadSchema } from "@solid-imager/core/search";
import {
	batchCcipExtractionRequestSchema,
	regionJobSchema,
} from "@solid-imager/core/tagging";
import { tagDictionaryJobPayloadSchema } from "@solid-imager/core/tags";
import { generateThumbnailJobPayloadSchema } from "@solid-imager/core/thumbnails";
export const autoTaggingPayloadSchema = z.object({
	mediaId: z.uuid(),
	force: z.boolean().optional(),
});

export const bulkTaggingDispatchPayloadSchema = z.object({
	force: z.boolean().optional(),
	batchSize: z.number().int().positive().optional(),
	mediaSourceId: z.uuid().optional(),
});

const singleExtractionPayloadSchema = z.object({
	mediaIds: z.never().optional(),
	mediaId: z.uuid(),
	force: z.boolean().default(false),
});

const batchExtractionPayloadSchema = z.object({
	mediaId: z.never().optional(),
	mediaIds: z.array(z.uuid()).min(1).max(25),
	force: z.boolean().default(false),
});

export const extractionPayloadSchema = z.union([
	singleExtractionPayloadSchema,
	batchExtractionPayloadSchema,
]);

export const batchCcipDispatchPayloadSchema = z.object({
	force: z.boolean().default(false),
	batchSize: z.number().int().min(1).max(5000).optional(),
	mediaSourceId: z.uuid().optional(),
});

export const batchPayloadSchema = batchCcipExtractionRequestSchema.extend({
	cursor: z.uuid().optional(),
	processed: z.number().int().nonnegative().default(0),
	failed: z.number().int().nonnegative().default(0),
	total: z.number().int().nonnegative().default(0),
});

// Older Bun.SQL writers stored this one nested object as JSON text.
// Decode one layer only, then validate exactly like a new checkpoint.
const uploadInputSchema = z.preprocess(
	(value) => {
		if (typeof value !== "string") return value;
		try {
			const decoded: unknown = JSON.parse(value);
			return decoded;
		} catch {
			return value;
		}
	},
	z.object({
		attempt: z.number().int().positive(),
		expiresAt: z.number(),
		name: z.string(),
		mime: z.string(),
		options: uploadMediaRequestSchema,
	}),
);
export const retryPayload = z.object({
	relativePath: z.string().optional(),
	uploadInput: uploadInputSchema.optional(),
});

// Transport strings stop at the decoder. Each schema must bind a typed
// operation, and the worker must implement every operation.
type Operations = {
	refreshDictionary(): Promise<unknown>;
	clusterCharacters(): Promise<unknown>;
	prepareMedia(mediaId: string): Promise<unknown>;
	submitImport(): Promise<unknown>;
	download(): Promise<unknown>;
	tagRegion(
		payload: z.output<typeof regionJobSchema>,
		sourceId: string,
	): Promise<unknown>;
	tag(): Promise<unknown>;
	embed(): Promise<unknown>;
	embedBatch(): Promise<unknown>;
	extractCcip(): Promise<unknown>;
	dispatchTags(): Promise<unknown>;
	dispatchCcip(): Promise<unknown>;
	thumbnail(): Promise<unknown>;
	exportSource(): Promise<unknown>;
	restoreSource(): Promise<unknown>;
};
function workerJob<T extends string, P extends z.ZodType>(
	type: T,
	payload: P,
	execute: (operations: Operations) => Promise<unknown>,
	scope: "global" | "source" = "source",
) {
	return z
		.object({
			type: z.literal(type),
			payload,
			mediaSourceId: scope === "source" ? z.uuid() : z.uuid().nullable(),
		})
		.transform((data) => ({
			...data,
			execute,
		}));
}

// Keep the raw payload for durable metadata (import ownership, saved downloads,
// vector revisions). Zod's parsed objects strip fields outside each handler's input.
export const workerJobSchema = z.discriminatedUnion("type", [
	workerJob(
		"tag_dictionary_refresh",
		tagDictionaryJobPayloadSchema,
		(ops) => ops.refreshDictionary(),
		"global",
	),
	workerJob(
		"character_clustering",
		startCharacterClusteringSchema,
		(ops) => ops.clusterCharacters(),
		"global",
	),
	z
		.object({
			type: z.literal("processMedia"),
			mediaSourceId: z.uuid(),
			payload: z.object({
				mediaId: z.uuid(),
				sourcePath: z.string().min(1),
				skipMetadataExtraction: z.boolean().optional(),
			}),
		})
		.transform((data) => ({
			...data,
			execute: (ops: Operations) => ops.prepareMedia(data.payload.mediaId),
		})),
	workerJob(
		"import_upload",
		retryPayload.extend({
			...importBatchContextSchema.shape,
			uploadInput: uploadInputSchema,
		}),
		(ops) => ops.submitImport(),
	),
	workerJob(
		"import_register",
		retryPayload.extend(importBatchContextSchema.shape),
		(ops) => ops.submitImport(),
	),
	workerJob(
		"downloadImage",
		downloadItemSchema.required({ targetUrl: true }),
		(ops) => ops.download(),
	),
	workerJob("auto_tagging", autoTaggingPayloadSchema, (ops) => ops.tag()),
	workerJob(
		"extract_embedding_vector",
		embeddingExtractionPayloadSchema,
		(ops) => ops.embed(),
	),
	workerJob(
		"extract_embedding_batch",
		batchPayloadSchema,
		(ops) => ops.embedBatch(),
		"global",
	),
	workerJob("extract_ccip_vector", extractionPayloadSchema, (ops) =>
		ops.extractCcip(),
	),
	z
		.object({
			type: z.literal("region_tagging"),
			mediaSourceId: z.uuid(),
			payload: regionJobSchema,
		})
		.transform((data) => ({
			...data,
			execute: (ops: Operations) =>
				ops.tagRegion(data.payload, data.mediaSourceId),
		})),
	workerJob(
		"bulk_tagging_dispatch",
		bulkTaggingDispatchPayloadSchema,
		(ops) => ops.dispatchTags(),
		"global",
	),
	workerJob(
		"batch_ccip_dispatch",
		batchCcipDispatchPayloadSchema,
		(ops) => ops.dispatchCcip(),
		"global",
	),
	workerJob("generate_thumbnail", generateThumbnailJobPayloadSchema, (ops) =>
		ops.thumbnail(),
	),
	workerJob("source_export", sourceExportJobPayloadSchema, (ops) =>
		ops.exportSource(),
	),
	workerJob("source_restore", sourceRestoreJobPayloadSchema, (ops) =>
		ops.restoreSource(),
	),
]);
