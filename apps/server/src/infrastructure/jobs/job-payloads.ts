import type { MediaTaskKind } from "@solid-imager/core/processing";
import * as ark from "@solid-imager/core/validation";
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
export const autoTaggingPayloadSchema = ark.object({
	mediaId: ark.uuid(),
	force: ark.boolean().optional(),
});

export const bulkTaggingDispatchPayloadSchema = ark.object({
	force: ark.boolean().optional(),
	batchSize: ark.number().int().positive().optional(),
	mediaSourceId: ark.uuid().optional(),
});

const singleExtractionPayloadSchema = ark.object({
	mediaIds: ark.never().optional(),
	mediaId: ark.uuid(),
	force: ark.boolean().default(false),
});

const batchExtractionPayloadSchema = ark.object({
	mediaId: ark.never().optional(),
	mediaIds: ark.array(ark.uuid()).min(1).max(25),
	force: ark.boolean().default(false),
});

export const extractionPayloadSchema = ark.union([
	singleExtractionPayloadSchema,
	batchExtractionPayloadSchema,
]);

export const batchCcipDispatchPayloadSchema = ark.object({
	force: ark.boolean().default(false),
	batchSize: ark.number().int().min(1).max(5000).optional(),
	mediaSourceId: ark.uuid().optional(),
});

export const batchPayloadSchema = batchCcipExtractionRequestSchema.extend({
	cursor: ark.uuid().optional(),
	processed: ark.number().int().nonnegative().default(0),
	failed: ark.number().int().nonnegative().default(0),
	total: ark.number().int().nonnegative().default(0),
});

// Older Bun.SQL writers stored this one nested object as JSON text.
// Decode one layer only, then validate exactly like a new checkpoint.
const uploadInputSchema = ark.preprocess(
	(value) => {
		if (typeof value !== "string") return value;
		try {
			const decoded: unknown = JSON.parse(value);
			return decoded;
		} catch {
			return value;
		}
	},
	ark.object({
		attempt: ark.number().int().positive(),
		expiresAt: ark.number(),
		name: ark.string(),
		mime: ark.string(),
		options: uploadMediaRequestSchema,
	}),
);
export const retryPayload = ark.object({
	relativePath: ark.string().optional(),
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
		payload: ark.Output<typeof regionJobSchema>,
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
export type MediaTicketPlan = {
	targets: { mediaId: string; kind: MediaTaskKind }[];
	force: boolean;
	grouped?: boolean;
	ingestion?: { skipMetadataExtraction: boolean };
};

function workerJob<T extends string, P extends object>(
	type: T,
	payload: ark.Schema<P, unknown>,
	execute: (operations: Operations, payload: P) => Promise<unknown>,
	options: {
		global?: boolean;
		mediaPlan?: (payload: P) => MediaTicketPlan;
	} = {},
) {
	return ark
		.object({
			type: ark.literal(type),
			payload,
			mediaSourceId: options.global ? ark.uuid().nullable() : ark.uuid(),
		})
		.transform((data) => ({
			...data,
			execute: (ops: Operations) => execute(ops, data.payload),
			mediaPlan: options.mediaPlan?.(data.payload),
		}));
}

// Keep the raw payload for durable metadata (import ownership, saved downloads,
// vector revisions). Parsed objects strip fields outside each handler's input.
export const workerJobSchema = ark.discriminatedUnion("type", [
	workerJob(
		"tag_dictionary_refresh",
		tagDictionaryJobPayloadSchema,
		(ops) => ops.refreshDictionary(),
		{ global: true },
	),
	workerJob(
		"character_clustering",
		startCharacterClusteringSchema,
		(ops) => ops.clusterCharacters(),
		{ global: true },
	),
	workerJob(
		"processMedia",
		ark.object({
			mediaId: ark.uuid(),
			sourcePath: ark.string().min(1),
			skipMetadataExtraction: ark.boolean().optional(),
		}),
		(ops, payload) => ops.prepareMedia(payload.mediaId),
		{
			mediaPlan: ({ mediaId, skipMetadataExtraction = false }) => {
				const targets: MediaTicketPlan["targets"] = [];
				if (!skipMetadataExtraction)
					targets.push({ mediaId, kind: "metadata" });
				targets.push({ mediaId, kind: "thumbnail" });
				return { targets, force: true, ingestion: { skipMetadataExtraction } };
			},
		},
	),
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
	workerJob("auto_tagging", autoTaggingPayloadSchema, (ops) => ops.tag(), {
		mediaPlan: ({ mediaId, force = false }) => ({
			targets: [{ mediaId, kind: "tagging" }],
			force,
		}),
	}),
	workerJob(
		"extract_embedding_vector",
		embeddingExtractionPayloadSchema,
		(ops) => ops.embed(),
	),
	workerJob(
		"extract_embedding_batch",
		batchPayloadSchema,
		(ops) => ops.embedBatch(),
		{ global: true },
	),
	workerJob(
		"extract_ccip_vector",
		extractionPayloadSchema,
		(ops) => ops.extractCcip(),
		{
			mediaPlan: (payload) => {
				const ids = new Set(payload.mediaIds ?? [payload.mediaId]);
				return {
					targets: Array.from(ids, (mediaId) => ({
						mediaId,
						kind: "ccip" as const,
					})),
					force: payload.force,
					grouped: ids.size > 1,
				};
			},
		},
	),
	ark
		.object({
			type: ark.literal("region_tagging"),
			mediaSourceId: ark.uuid(),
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
		{ global: true },
	),
	workerJob(
		"batch_ccip_dispatch",
		batchCcipDispatchPayloadSchema,
		(ops) => ops.dispatchCcip(),
		{ global: true },
	),
	workerJob(
		"generate_thumbnail",
		generateThumbnailJobPayloadSchema,
		(ops) => ops.thumbnail(),
		{
			mediaPlan: ({ mediaId }) => ({
				targets: [{ mediaId, kind: "thumbnail" }],
				force: true,
			}),
		},
	),
	workerJob("source_export", sourceExportJobPayloadSchema, (ops) =>
		ops.exportSource(),
	),
	workerJob("source_restore", sourceRestoreJobPayloadSchema, (ops) =>
		ops.restoreSource(),
	),
]);
