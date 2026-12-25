import type { SourceEvent } from "@solid-imager/core/events";
import { createSharedEventSubscription } from "@solid-imager/ui/event-stream";
import {
	createSourceEventTransport,
	type MediaSourceEventTransport,
	type UseMediaSourceEventsOptions,
	useMediaSourceEvents as useMediaSourceEventsShared,
} from "@solid-imager/ui/source-events";
import { type Accessor, createMemo, merge } from "solid-js";
import { orpc } from "~/infrastructure/api-clients/orpc-client";

export type {
	AllJobsCompletedEvent,
	JobProgressEvent,
	MediaAddedEvent,
	MediaChangedEvent,
	MediaCopiedEvent,
	MediaDeletedEvent,
	MediaMovedEvent,
	SourceSyncStatusEvent,
	ThumbnailGeneratedEvent,
	WatcherErrorEvent,
} from "@solid-imager/core/events";

type MediaSourceEventsOptions = Omit<UseMediaSourceEventsOptions, "transport">;

export const subscribeAllSourceEvents =
	createSharedEventSubscription<SourceEvent>((signal) =>
		orpc.sources.events({ id: "*" }, { signal }),
	);

const ALL_SOURCE_TRANSPORT: MediaSourceEventTransport = {
	listen: subscribeAllSourceEvents,
};

export function createTauriTransport(
	mediaSourceId: Accessor<string | undefined>,
): Accessor<MediaSourceEventTransport> {
	return createMemo(() => {
		const id = mediaSourceId();
		if (id === "*") return ALL_SOURCE_TRANSPORT;
		return createSourceEventTransport(
			() => id,
			(sourceId, signal) => orpc.sources.events({ id: sourceId }, { signal }),
		);
	});
}

export function useMediaSourceEvents(
	mediaSourceId: Accessor<string | undefined>,
	options: MediaSourceEventsOptions = {},
): void {
	const transport = createTauriTransport(mediaSourceId);

	useMediaSourceEventsShared(
		merge(options, {
			get transport() {
				return transport();
			},
		}),
	);
}
