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
import { regionJobSchema } from "@solid-imager/core/tagging";
import { tagDictionaryJobPayloadSchema } from "@solid-imager/core/tags";
import { generateThumbnailJobPayloadSchema } from "@solid-imager/core/thumbnails";

export const autoTaggingPayloadSchema = type({
	mediaId: "string.uuid",
	"force?": "boolean",
});

export const extractionPayloadSchema = type({
	"mediaIds?": "undefined",
	mediaId: "string.uuid",
	force: "boolean = false",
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

export type MediaTicketPlan = {
	targets: { mediaId: string; kind: MediaTaskKind }[];
	force: boolean;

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
export const workerJobSchema = type({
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
