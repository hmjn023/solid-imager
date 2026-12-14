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
	regionRefSchema,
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

const uploadInputSchema = z.object({
	attempt: z.number().int().positive(),
	expiresAt: z.number(),
	name: z.string(),
	mime: z.string(),
	options: uploadMediaRequestSchema,
});
export const retryPayload = z.object({
	relativePath: z.string().optional(),
	uploadInput: uploadInputSchema.optional(),
});

function workerJob<T extends string, P extends z.ZodType>(
	type: T,
	payload: P,
	scope: "global" | "source" = "source",
) {
	return z.object({
		type: z.literal(type),
		payload,
		mediaSourceId: scope === "source" ? z.uuid() : z.uuid().nullable(),
	});
}

// Keep the raw payload for durable metadata (import ownership, saved downloads,
// vector revisions). Zod's parsed objects strip fields outside each handler's input.
export const workerJobSchema = z.discriminatedUnion("type", [
	workerJob("tag_dictionary_refresh", tagDictionaryJobPayloadSchema, "global"),
	workerJob("character_clustering", startCharacterClusteringSchema, "global"),
	workerJob(
		"processMedia",
		z.object({
			mediaId: z.uuid(),
			sourcePath: z.string().min(1),
			skipMetadataExtraction: z.boolean().optional(),
		}),
	),
	workerJob(
		"import_upload",
		retryPayload.extend({
			...importBatchContextSchema.shape,
			uploadInput: uploadInputSchema,
		}),
	),
	workerJob(
		"import_register",
		retryPayload.extend(importBatchContextSchema.shape),
	),
	workerJob("downloadImage", downloadItemSchema.required({ targetUrl: true })),
	workerJob("region_tagging", regionRefSchema),
	workerJob("auto_tagging", autoTaggingPayloadSchema),
	workerJob("extract_embedding_vector", embeddingExtractionPayloadSchema),
	workerJob("extract_embedding_batch", batchPayloadSchema, "global"),
	workerJob("extract_ccip_vector", extractionPayloadSchema),
	workerJob(
		"bulk_tagging_dispatch",
		bulkTaggingDispatchPayloadSchema,
		"global",
	),
	workerJob("batch_ccip_dispatch", batchCcipDispatchPayloadSchema, "global"),
	workerJob("generate_thumbnail", generateThumbnailJobPayloadSchema),
	workerJob("source_export", sourceExportJobPayloadSchema),
	workerJob("source_restore", sourceRestoreJobPayloadSchema),
]);
