import type { SourceEvent } from "@solid-imager/core/events";
import { createSharedEventSubscription } from "@solid-imager/ui/event-stream";
import {
	createSourceEventTransport,
	type MediaSourceEventTransport,
	type UseMediaSourceEventsOptions,
	useMediaSourceEvents as useMediaSourceEventsShared,
} from "@solid-imager/ui/source-events";
import { type Accessor, createMemo, merge } from "solid-js";
import { desktop, orpc } from "~/orpc-client";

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
	desktop?.subscribeSources ??
	createSharedEventSubscription<SourceEvent>((signal) =>
		orpc.sources.events({ id: "*" }, { signal }),
	);

const ALL_SOURCE_TRANSPORT: MediaSourceEventTransport = {
	listen: subscribeAllSourceEvents,
};

export function createDesktopTransport(
	mediaSourceId: Accessor<string | undefined>,
): Accessor<MediaSourceEventTransport> {
	return createMemo(() => {
		const id = mediaSourceId();
		if (id === "*") return ALL_SOURCE_TRANSPORT;
		if (desktop)
			return {
				listen(handler: (event: SourceEvent) => void) {
					return subscribeAllSourceEvents((event) => {
						if (!id) return;
						const data = event.data;
						if (
							"mediaSourceId" in data &&
							data.mediaSourceId &&
							data.mediaSourceId !== id
						)
							return;
						if (
							"sourceId" in data &&
							data.sourceId &&
							data.sourceId !== id &&
							data.targetId !== id
						)
							return;
						handler(event);
					});
				},
			};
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
	const transport = createDesktopTransport(mediaSourceId);

	useMediaSourceEventsShared(
		merge(options, {
			get transport() {
				return transport();
			},
		}),
	);
}
