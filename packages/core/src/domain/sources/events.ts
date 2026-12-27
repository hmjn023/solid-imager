import "../../ark.config";
import { type } from "arktype";
import { importWorkProgressSchema } from "../jobs/import-batch";
import { isPlainObject, uuidSchema } from "../shared/primitives";
import { thumbnailSizeSchema } from "../thumbnails/schemas";
import { mediaSourceSyncStateSchema } from "./schemas";

const sourceScopedEventSchema = type({
	"mediaSourceId?": uuidSchema,
	filePath: "string",
	"mediaId?": uuidSchema,
	"timestamp?": "string",
});

export const mediaAddedEventSchema = sourceScopedEventSchema;
export type MediaAddedEvent = typeof mediaAddedEventSchema.infer;

export const mediaDeletedEventSchema = sourceScopedEventSchema.merge({
	mediaId: uuidSchema,
});
export type MediaDeletedEvent = typeof mediaDeletedEventSchema.infer;

export const mediaChangedEventSchema = sourceScopedEventSchema;
export type MediaChangedEvent = typeof mediaChangedEventSchema.infer;

export const mediaCopiedEventSchema = type({
	"sourceId?": uuidSchema,
	"targetId?": uuidSchema,
	"sourceMediaId?": uuidSchema,
	"mediaId?": uuidSchema,
	"media?": "unknown",
	"timestamp?": "string",
}).narrow(isPlainObject);
export type MediaCopiedEvent = typeof mediaCopiedEventSchema.infer;

/** Move notification; type identifies the source or target side. */
export const mediaMovedEventSchema = type({
	type: "'source' | 'target'",
	"sourceId?": uuidSchema,
	"targetId?": uuidSchema,
	"mediaId?": uuidSchema,
	"media?": "unknown",
	"timestamp?": "string",
});
export type MediaMovedEvent = typeof mediaMovedEventSchema.infer;

export const thumbnailGeneratedEventSchema = type({
	"mediaSourceId?": uuidSchema,
	mediaId: uuidSchema,
	"filePath?": "string",
	"timestamp?": "string",
	"size?": thumbnailSizeSchema,
});
export type ThumbnailGeneratedEvent =
	typeof thumbnailGeneratedEventSchema.infer;

export const allJobsCompletedEventSchema = type({
	"mediaSourceId?": uuidSchema,
	processed: "number",
});
export type AllJobsCompletedEvent = typeof allJobsCompletedEventSchema.infer;

export const watcherErrorEventSchema = type({
	"mediaSourceId?": uuidSchema,
	"error?": "string",
	"timestamp?": "string",
}).narrow(isPlainObject);
export type WatcherErrorEvent = typeof watcherErrorEventSchema.infer;

/** Reports the current synchronization state of a media source. */
export const sourceSyncStatusEventSchema = type({
	mediaSourceId: uuidSchema,
	status: mediaSourceSyncStateSchema,
	"progress?": type({
		processed: "number.integer >= 0",
		total: "number.integer > 0",
	}).narrow(({ processed, total }) => processed <= total),
	"message?": "string",
	"timestamp?": "string",
});
export type SourceSyncStatusEvent = typeof sourceSyncStatusEventSchema.infer;

/** Progress counts for a job, with an optional job identifier. */
export const jobProgressEventSchema = type({
	"jobId?": "string",
	"created?": "boolean",
	processed: "number",
	total: "number",
	"failed?": "0 <= number.integer <= 9007199254740991",
	"cancelled?": "0 <= number.integer <= 9007199254740991",
	"importWork?": importWorkProgressSchema,
});
export type JobProgressEvent = typeof jobProgressEventSchema.infer;

export const jobCompletedEventSchema = type({
	/** Internal import work updates its parent instead of refreshing the job list. */
	"importBatchId?": uuidSchema,
	"jobId?": "string",
	"message?": "string",
}).narrow(isPlainObject);
export type JobCompletedEvent = typeof jobCompletedEventSchema.infer;

export const jobRetriedEventSchema = type({
	"jobId?": "string",
	"message?": "string",
}).narrow(isPlainObject);
export type JobRetriedEvent = typeof jobRetriedEventSchema.infer;

export const jobFailedEventSchema = type({
	/** Internal import work updates its parent instead of refreshing the job list. */
	"importBatchId?": uuidSchema,
	"jobId?": "string",
	"error?": "string",
}).narrow(isPlainObject);
export type JobFailedEvent = typeof jobFailedEventSchema.infer;

export const jobCancelledEventSchema = type({
	/** Internal import work updates its parent instead of refreshing the job list. */
	"importBatchId?": uuidSchema,
	"jobId?": "string",
	"message?": "string",
}).narrow(isPlainObject);
export type JobCancelledEvent = typeof jobCancelledEventSchema.infer;

export const downloadErrorEventSchema = type({
	url: "string",
	error: "string",
});
export type DownloadErrorEvent = typeof downloadErrorEventSchema.infer;

export const importRequestCreatedEventSchema = type({
	count: "number",
});
export type ImportRequestCreatedEvent =
	typeof importRequestCreatedEventSchema.infer;

export const importRequestProcessedEventSchema = type({
	processedCount: "number",
});
export type ImportRequestProcessedEvent =
	typeof importRequestProcessedEventSchema.infer;

export const importRequestDeletedEventSchema = type({
	jobIds: uuidSchema.array(),
});
export type ImportRequestDeletedEvent =
	typeof importRequestDeletedEventSchema.infer;

/** Source-scoped event envelope, discriminated by event name. */
export const sourceEventSchema = type({
	event: "'media-added'",
	data: mediaAddedEventSchema,
})
	.or({
		event: "'media-deleted'",
		data: mediaDeletedEventSchema,
	})
	.or({
		event: "'media-changed'",
		data: mediaChangedEventSchema,
	})
	.or({
		event: "'media-copied'",
		data: mediaCopiedEventSchema,
	})
	.or({
		event: "'media-moved'",
		data: mediaMovedEventSchema,
	})
	.or({
		event: "'thumbnail-generated'",
		data: thumbnailGeneratedEventSchema,
	})
	.or({
		event: "'all-jobs-completed'",
		data: allJobsCompletedEventSchema,
	})
	.or({
		event: "'watcher-error'",
		data: watcherErrorEventSchema,
	})
	.or({
		event: "'source-sync-status'",
		data: sourceSyncStatusEventSchema,
	})
	.or({
		event: "'download-error'",
		data: downloadErrorEventSchema,
	});
export type SourceEvent = typeof sourceEventSchema.infer;
export type SourceEventName = SourceEvent["event"];
/** Payload associated with a particular source event name. */
export type SourceEventData<TName extends SourceEventName> = Extract<
	SourceEvent,
	{ event: TName }
>["data"];
/** Publishes a typed source event to the specified source. */
export type SourceEventPublisher = <TName extends SourceEventName>(
	mediaSourceId: string,
	eventType: TName,
	data: SourceEventData<TName>,
) => void;
/** Source event name and matching payload for dispatch. */
export type SourceEventCommand = {
	[TName in SourceEventName]: {
		event: TName;
		payload: SourceEventData<TName>;
	};
}[SourceEventName];

/** Job event envelope, discriminated by event name. */
export const jobEventSchema = type({
	event: "'job-progress'",
	data: jobProgressEventSchema,
})
	.or({
		event: "'job-retried'",
		data: jobRetriedEventSchema,
	})
	.or({
		event: "'job-cancellation-requested'",
		data: jobCancelledEventSchema,
	})
	.or({
		event: "'job-completed'",
		data: jobCompletedEventSchema,
	})
	.or({
		event: "'job-failed'",
		data: jobFailedEventSchema,
	})
	.or({
		event: "'job-cancelled'",
		data: jobCancelledEventSchema,
	});
export type JobEvent = typeof jobEventSchema.infer;
export type JobEventName = JobEvent["event"];
/** Payload associated with a particular job event name. */
export type JobEventData<TName extends JobEventName> = Extract<
	JobEvent,
	{ event: TName }
>["data"];

/** Import request event envelope, discriminated by event name. */
export const importEventSchema = type({
	event: "'import-request:created'",
	data: importRequestCreatedEventSchema,
})
	.or({
		event: "'import-request:processed'",
		data: importRequestProcessedEventSchema,
	})
	.or({
		event: "'import-request:deleted'",
		data: importRequestDeletedEventSchema,
	});
export type ImportEvent = typeof importEventSchema.infer;
export type ImportEventName = ImportEvent["event"];
/** Payload associated with a particular import event name. */
export type ImportEventData<TName extends ImportEventName> = Extract<
	ImportEvent,
	{ event: TName }
>["data"];
