import * as ark from "../../validation";
import { importWorkProgressSchema } from "../jobs/import-batch";
import { thumbnailSizeSchema } from "../thumbnails/schemas";
import { mediaSourceSyncStateSchema } from "./schemas";

const sourceScopedEventSchema = ark.object({
	mediaSourceId: ark.uuid().optional(),
	filePath: ark.string(),
	mediaId: ark.uuid().optional(),
	timestamp: ark.string().optional(),
});

export const mediaAddedEventSchema = sourceScopedEventSchema;
export type MediaAddedEvent = ark.Output<typeof mediaAddedEventSchema>;

export const mediaDeletedEventSchema = sourceScopedEventSchema.extend({
	mediaId: ark.uuid(),
});
export type MediaDeletedEvent = ark.Output<typeof mediaDeletedEventSchema>;

export const mediaChangedEventSchema = sourceScopedEventSchema;
export type MediaChangedEvent = ark.Output<typeof mediaChangedEventSchema>;

export const mediaCopiedEventSchema = ark.object({
	sourceId: ark.uuid().optional(),
	targetId: ark.uuid().optional(),
	sourceMediaId: ark.uuid().optional(),
	mediaId: ark.uuid().optional(),
	media: ark.unknown().optional(),
	timestamp: ark.string().optional(),
});
export type MediaCopiedEvent = ark.Output<typeof mediaCopiedEventSchema>;

/** Move notification; type identifies the source or target side. */
export const mediaMovedEventSchema = ark.object({
	type: ark.enum(["source", "target"]),
	sourceId: ark.uuid().optional(),
	targetId: ark.uuid().optional(),
	mediaId: ark.uuid().optional(),
	media: ark.unknown().optional(),
	timestamp: ark.string().optional(),
});
export type MediaMovedEvent = ark.Output<typeof mediaMovedEventSchema>;

export const thumbnailGeneratedEventSchema = ark.object({
	mediaSourceId: ark.uuid().optional(),
	mediaId: ark.uuid(),
	filePath: ark.string().optional(),
	timestamp: ark.string().optional(),
	size: thumbnailSizeSchema.optional(),
});
export type ThumbnailGeneratedEvent = ark.Output<
	typeof thumbnailGeneratedEventSchema
>;

export const allJobsCompletedEventSchema = ark.object({
	mediaSourceId: ark.uuid().optional(),
	processed: ark.number(),
});
export type AllJobsCompletedEvent = ark.Output<
	typeof allJobsCompletedEventSchema
>;

export const watcherErrorEventSchema = ark.object({
	mediaSourceId: ark.uuid().optional(),
	error: ark.string().optional(),
	timestamp: ark.string().optional(),
});
export type WatcherErrorEvent = ark.Output<typeof watcherErrorEventSchema>;

/** Reports the current synchronization state of a media source. */
export const sourceSyncStatusEventSchema = ark.object({
	mediaSourceId: ark.uuid(),
	status: mediaSourceSyncStateSchema,
	message: ark.string().optional(),
	timestamp: ark.string().optional(),
});
export type SourceSyncStatusEvent = ark.Output<
	typeof sourceSyncStatusEventSchema
>;

/** Progress counts for a job, with an optional job identifier. */
export const jobProgressEventSchema = ark.object({
	jobId: ark.string().optional(),
	created: ark.boolean().optional(),
	processed: ark.number(),
	total: ark.number(),
	failed: ark.number().int().nonnegative().optional(),
	cancelled: ark.number().int().nonnegative().optional(),
	importWork: importWorkProgressSchema.optional(),
});
export type JobProgressEvent = ark.Output<typeof jobProgressEventSchema>;

export const jobCompletedEventSchema = ark.object({
	/** Internal import work updates its parent instead of refreshing the job list. */
	importBatchId: ark.uuid().optional(),
	jobId: ark.string().optional(),
	message: ark.string().optional(),
});
export type JobCompletedEvent = ark.Output<typeof jobCompletedEventSchema>;

export const jobRetriedEventSchema = ark.object({
	jobId: ark.string().optional(),
	message: ark.string().optional(),
});
export type JobRetriedEvent = ark.Output<typeof jobRetriedEventSchema>;

export const jobFailedEventSchema = ark.object({
	/** Internal import work updates its parent instead of refreshing the job list. */
	importBatchId: ark.uuid().optional(),
	jobId: ark.string().optional(),
	error: ark.string().optional(),
});
export type JobFailedEvent = ark.Output<typeof jobFailedEventSchema>;

export const jobCancelledEventSchema = ark.object({
	/** Internal import work updates its parent instead of refreshing the job list. */
	importBatchId: ark.uuid().optional(),
	jobId: ark.string().optional(),
	message: ark.string().optional(),
});
export type JobCancelledEvent = ark.Output<typeof jobCancelledEventSchema>;

export const downloadErrorEventSchema = ark.object({
	url: ark.string(),
	error: ark.string(),
});
export type DownloadErrorEvent = ark.Output<typeof downloadErrorEventSchema>;

export const importRequestCreatedEventSchema = ark.object({
	count: ark.number(),
});
export type ImportRequestCreatedEvent = ark.Output<
	typeof importRequestCreatedEventSchema
>;

export const importRequestProcessedEventSchema = ark.object({
	processedCount: ark.number(),
});
export type ImportRequestProcessedEvent = ark.Output<
	typeof importRequestProcessedEventSchema
>;

export const importRequestDeletedEventSchema = ark.object({
	jobIds: ark.array(ark.uuid()),
});
export type ImportRequestDeletedEvent = ark.Output<
	typeof importRequestDeletedEventSchema
>;

/** Source-scoped event envelope, discriminated by event name. */
export const sourceEventSchema = ark.discriminatedUnion("event", [
	ark.object({
		event: ark.literal("media-added"),
		data: mediaAddedEventSchema,
	}),
	ark.object({
		event: ark.literal("media-deleted"),
		data: mediaDeletedEventSchema,
	}),
	ark.object({
		event: ark.literal("media-changed"),
		data: mediaChangedEventSchema,
	}),
	ark.object({
		event: ark.literal("media-copied"),
		data: mediaCopiedEventSchema,
	}),
	ark.object({
		event: ark.literal("media-moved"),
		data: mediaMovedEventSchema,
	}),
	ark.object({
		event: ark.literal("thumbnail-generated"),
		data: thumbnailGeneratedEventSchema,
	}),
	ark.object({
		event: ark.literal("all-jobs-completed"),
		data: allJobsCompletedEventSchema,
	}),
	ark.object({
		event: ark.literal("watcher-error"),
		data: watcherErrorEventSchema,
	}),
	ark.object({
		event: ark.literal("source-sync-status"),
		data: sourceSyncStatusEventSchema,
	}),
	ark.object({
		event: ark.literal("download-error"),
		data: downloadErrorEventSchema,
	}),
]);
export type SourceEvent = ark.Output<typeof sourceEventSchema>;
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
export const jobEventSchema = ark.discriminatedUnion("event", [
	ark.object({
		event: ark.literal("job-progress"),
		data: jobProgressEventSchema,
	}),
	ark.object({
		event: ark.literal("job-retried"),
		data: jobRetriedEventSchema,
	}),
	ark.object({
		event: ark.literal("job-cancellation-requested"),
		data: jobCancelledEventSchema,
	}),
	ark.object({
		event: ark.literal("job-completed"),
		data: jobCompletedEventSchema,
	}),
	ark.object({ event: ark.literal("job-failed"), data: jobFailedEventSchema }),
	ark.object({
		event: ark.literal("job-cancelled"),
		data: jobCancelledEventSchema,
	}),
]);
export type JobEvent = ark.Output<typeof jobEventSchema>;
export type JobEventName = JobEvent["event"];
/** Payload associated with a particular job event name. */
export type JobEventData<TName extends JobEventName> = Extract<
	JobEvent,
	{ event: TName }
>["data"];

/** Import request event envelope, discriminated by event name. */
export const importEventSchema = ark.discriminatedUnion("event", [
	ark.object({
		event: ark.literal("import-request:created"),
		data: importRequestCreatedEventSchema,
	}),
	ark.object({
		event: ark.literal("import-request:processed"),
		data: importRequestProcessedEventSchema,
	}),
	ark.object({
		event: ark.literal("import-request:deleted"),
		data: importRequestDeletedEventSchema,
	}),
]);
export type ImportEvent = ark.Output<typeof importEventSchema>;
export type ImportEventName = ImportEvent["event"];
/** Payload associated with a particular import event name. */
export type ImportEventData<TName extends ImportEventName> = Extract<
	ImportEvent,
	{ event: TName }
>["data"];
