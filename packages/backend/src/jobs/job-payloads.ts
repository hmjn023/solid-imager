import "@solid-imager/core/ark-config";
import type { MediaTaskKind } from "@solid-imager/core/processing";
import { type } from "arktype";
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
import { urlSchema } from "@solid-imager/core/primitives";
import { embeddingExtractionPayloadSchema } from "@solid-imager/core/search";
import {
	batchCcipExtractionRequestSchema,
	regionJobSchema,
	type RegionJob,
} from "@solid-imager/core/tagging";
import { tagDictionaryJobPayloadSchema } from "@solid-imager/core/tags";
import { generateThumbnailJobPayloadSchema } from "@solid-imager/core/thumbnails";

export const autoTaggingPayloadSchema = type({
	mediaId: "string.uuid",
	"force?": "boolean",
});

export const bulkTaggingDispatchPayloadSchema = type({
	"force?": "boolean",
	"batchSize?": "1 <= number.integer <= 9007199254740991",
	"mediaSourceId?": "string.uuid",
});

const singleExtractionPayloadSchema = type({
	"mediaIds?": "undefined",
	mediaId: "string.uuid",
	force: "boolean = false",
});

const batchExtractionPayloadSchema = type({
	"mediaId?": "undefined",
	mediaIds: "1 <= string.uuid[] <= 25",
	force: "boolean = false",
});

export const extractionPayloadSchema = singleExtractionPayloadSchema.or(
	batchExtractionPayloadSchema,
);

export const batchCcipDispatchPayloadSchema = type({
	force: "boolean = false",
	"batchSize?": "1 <= number.integer <= 5000",
	"mediaSourceId?": "string.uuid",
});

export const batchPayloadSchema = batchCcipExtractionRequestSchema.merge({
	"cursor?": "string.uuid",
	processed: "0 <= number.integer <= 9007199254740991 = 0",
	failed: "0 <= number.integer <= 9007199254740991 = 0",
	total: "0 <= number.integer <= 9007199254740991 = 0",
});

// Older Bun.SQL writers stored this one nested object as JSON text.
// Decode one layer only, then validate exactly like a new checkpoint.
function decodeUploadInputJson(value: unknown): unknown {
	if (typeof value !== "string") return value;
	try {
		const decoded: unknown = JSON.parse(value);
		return decoded;
	} catch {
		return value;
	}
}

const uploadInputObjectSchema = type({
	attempt: "1 <= number.integer <= 9007199254740991",
	expiresAt: "number",
	name: "string",
	mime: "string",
	options: uploadMediaRequestSchema,
});

const uploadInputSchema = type("unknown")
	.pipe(decodeUploadInputJson)
	.to(uploadInputObjectSchema);

export const retryPayload = type({
	"relativePath?": "string",
	"uploadInput?": uploadInputSchema,
});

// Transport strings stop at the decoder. Each schema must bind a typed
// operation, and the worker must implement every operation.
type Operations = {
	refreshDictionary(): Promise<unknown>;
	clusterCharacters(): Promise<unknown>;
	prepareMedia(mediaId: string): Promise<unknown>;
	submitImport(): Promise<unknown>;
	download(): Promise<unknown>;
	detectRegions(mediaId: string, sourceId: string): Promise<void>;
	tagRegion(payload: RegionJob, sourceId: string): Promise<unknown>;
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

const processMediaPayloadSchema = type({
	mediaId: "string.uuid",
	sourcePath: "string >= 1",
	"skipMetadataExtraction?": "boolean",
});

const importUploadPayloadSchema = retryPayload
	.merge(importBatchContextSchema)
	.merge({ uploadInput: uploadInputSchema });

const importRegisterPayloadSchema = retryPayload.merge(
	importBatchContextSchema,
);

const downloadJobPayloadSchema = downloadItemSchema.merge({
	targetUrl: urlSchema.message("Invalid target URL", "predicate"),
});

// Keep the raw payload for durable metadata (import ownership, saved downloads,
// vector revisions). Parsed objects strip fields outside each handler's input.
const rawWorkerJobSchema = type({
	type: "'tag_dictionary_refresh'",
	payload: tagDictionaryJobPayloadSchema,
	mediaSourceId: "string.uuid | null",
})
	.or({
		type: "'character_clustering'",
		payload: startCharacterClusteringSchema,
		mediaSourceId: "string.uuid | null",
	})
	.or({
		type: "'processMedia'",
		payload: processMediaPayloadSchema,
		mediaSourceId: "string.uuid",
	})
	.or({
		type: "'import_upload'",
		payload: importUploadPayloadSchema,
		mediaSourceId: "string.uuid",
	})
	.or({
		type: "'import_register'",
		payload: importRegisterPayloadSchema,
		mediaSourceId: "string.uuid",
	})
	.or({
		type: "'downloadImage'",
		payload: downloadJobPayloadSchema,
		mediaSourceId: "string.uuid",
	})
	.or({
		type: "'auto_tagging'",
		payload: autoTaggingPayloadSchema,
		mediaSourceId: "string.uuid",
	})
	.or({
		type: "'extract_embedding_vector'",
		payload: embeddingExtractionPayloadSchema,
		mediaSourceId: "string.uuid",
	})
	.or({
		type: "'extract_embedding_batch'",
		payload: batchPayloadSchema,
		mediaSourceId: "string.uuid | null",
	})
	.or({
		type: "'extract_ccip_vector'",
		payload: extractionPayloadSchema,
		mediaSourceId: "string.uuid",
	})
	.or({
		type: "'region_detection'",
		payload: importBatchContextSchema.merge({ mediaId: "string.uuid" }),
		mediaSourceId: "string.uuid",
	})
	.or({
		type: "'region_tagging'",
		payload: regionJobSchema,
		mediaSourceId: "string.uuid",
	})
	.or({
		type: "'bulk_tagging_dispatch'",
		payload: bulkTaggingDispatchPayloadSchema,
		mediaSourceId: "string.uuid | null",
	})
	.or({
		type: "'batch_ccip_dispatch'",
		payload: batchCcipDispatchPayloadSchema,
		mediaSourceId: "string.uuid | null",
	})
	.or({
		type: "'generate_thumbnail'",
		payload: generateThumbnailJobPayloadSchema,
		mediaSourceId: "string.uuid",
	})
	.or({
		type: "'source_export'",
		payload: sourceExportJobPayloadSchema,
		mediaSourceId: "string.uuid",
	})
	.or({
		type: "'source_restore'",
		payload: sourceRestoreJobPayloadSchema,
		mediaSourceId: "string.uuid",
	});

type RawWorkerJob = typeof rawWorkerJobSchema.infer;

function attachWorkerJob(data: RawWorkerJob) {
	switch (data.type) {
		case "tag_dictionary_refresh":
			return {
				...data,
				execute: (ops: Operations) => ops.refreshDictionary(),
				mediaPlan: undefined,
			};
		case "character_clustering":
			return {
				...data,
				execute: (ops: Operations) => ops.clusterCharacters(),
				mediaPlan: undefined,
			};
		case "processMedia": {
			const { mediaId, skipMetadataExtraction = false } = data.payload;
			const targets: MediaTicketPlan["targets"] = [];
			if (!skipMetadataExtraction) targets.push({ mediaId, kind: "metadata" });
			targets.push({ mediaId, kind: "thumbnail" });
			const mediaPlan: MediaTicketPlan = {
				targets,
				force: true,
				ingestion: { skipMetadataExtraction },
			};
			return {
				...data,
				execute: (ops: Operations) => ops.prepareMedia(mediaId),
				mediaPlan,
			};
		}
		case "import_upload":
		case "import_register":
			return {
				...data,
				execute: (ops: Operations) => ops.submitImport(),
				mediaPlan: undefined,
			};
		case "downloadImage":
			return {
				...data,
				execute: (ops: Operations) => ops.download(),
				mediaPlan: undefined,
			};
		case "auto_tagging": {
			const { mediaId, force = false } = data.payload;
			const mediaPlan: MediaTicketPlan = {
				targets: [{ mediaId, kind: "tagging" }],
				force,
			};
			return {
				...data,
				execute: (ops: Operations) => ops.tag(),
				mediaPlan,
			};
		}
		case "extract_embedding_vector":
			return {
				...data,
				execute: (ops: Operations) => ops.embed(),
				mediaPlan: undefined,
			};
		case "extract_embedding_batch":
			return {
				...data,
				execute: (ops: Operations) => ops.embedBatch(),
				mediaPlan: undefined,
			};
		case "extract_ccip_vector": {
			const ids = new Set(data.payload.mediaIds ?? [data.payload.mediaId]);
			const mediaPlan: MediaTicketPlan = {
				targets: Array.from(ids, (mediaId) => ({
					mediaId,
					kind: "ccip" as const,
				})),
				force: data.payload.force,
				grouped: ids.size > 1,
			};
			return {
				...data,
				execute: (ops: Operations) => ops.extractCcip(),
				mediaPlan,
			};
		}
		case "region_detection":
			return {
				...data,
				execute: (ops: Operations) =>
					ops.detectRegions(data.payload.mediaId, data.mediaSourceId),
				mediaPlan: undefined,
			};
		case "region_tagging":
			return {
				...data,
				execute: (ops: Operations) =>
					ops.tagRegion(data.payload, data.mediaSourceId),
				mediaPlan: undefined,
			};
		case "bulk_tagging_dispatch":
			return {
				...data,
				execute: (ops: Operations) => ops.dispatchTags(),
				mediaPlan: undefined,
			};
		case "batch_ccip_dispatch":
			return {
				...data,
				execute: (ops: Operations) => ops.dispatchCcip(),
				mediaPlan: undefined,
			};
		case "generate_thumbnail": {
			const mediaPlan: MediaTicketPlan = {
				targets: [{ mediaId: data.payload.mediaId, kind: "thumbnail" }],
				force: true,
			};
			return {
				...data,
				execute: (ops: Operations) => ops.thumbnail(),
				mediaPlan,
			};
		}
		case "source_export":
			return {
				...data,
				execute: (ops: Operations) => ops.exportSource(),
				mediaPlan: undefined,
			};
		case "source_restore":
			return {
				...data,
				execute: (ops: Operations) => ops.restoreSource(),
				mediaPlan: undefined,
			};
	}
}

export const workerJobSchema = rawWorkerJobSchema.pipe(attachWorkerJob);
