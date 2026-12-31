import type { batchParentJobTypes } from "@solid-imager/core/jobs";
import type { workerJobSchema } from "@solid-imager/backend/jobs/job-payloads";

type RunType =
	| (typeof workerJobSchema.infer)["type"]
	| (typeof batchParentJobTypes)[number]
	| "import_batch_target"
	| "extract_embedding_batch"
	| "bulk_tagging_dispatch"
	| "batch_ccip_dispatch";
export const runDestinations = {
	downloadImage: "download_runs",
	import_batch_parent: "batch_runs",
	batch_embedding_parent: "batch_runs",
	batch_ccip_parent: "batch_runs",
	bulk_tagging_parent: "batch_runs",
	thumbnail_generation_parent: "batch_runs",
	import_batch_target: "batch_items",
	extract_embedding_batch: "batch_dispatch_runs",
	batch_ccip_dispatch: "batch_dispatch_runs",
	bulk_tagging_dispatch: "batch_dispatch_runs",
	processMedia: "media_runs",
	region_detection_parent: "region_detection_batches",
	region_detection: "region_detection_runs",
	region_tagging: "region_runs",
	auto_tagging: "media_runs",
	extract_ccip_vector: "media_runs",
	extract_embedding_vector: "media_runs",
	generate_thumbnail: "media_runs",
	import_upload: "submission_runs",
	import_register: "submission_runs",
	source_export: "source_transfer_runs",
	source_restore: "source_transfer_runs",
	tag_dictionary_refresh: "maintenance_runs",
	character_clustering: "maintenance_runs",
} satisfies Record<RunType, string>;

const destinations = new Map(
	Object.entries({ ...runDestinations, import_request: "import_requests" }),
);
export function destinationFor(type: string) {
	return destinations.get(type) ?? "unclassified";
}
