import type { SourceEvent } from "@solid-imager/core/events";
import {
	mediaDetailsQueryKeys,
	searchQueryKeys,
	sourceMediaQueryKeys,
} from "@solid-imager/ui/query";
import {
	createSourceEventTransport,
	type MediaSourceEventTransport,
	type UseMediaSourceEventsOptions,
	useMediaSourceEvents as useMediaSourceEventsShared,
} from "@solid-imager/ui/source-events";
import { type QueryClient, useQueryClient } from "@tanstack/solid-query";
import { useLocation } from "@tanstack/solid-router";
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

type SourceEventHandler = Parameters<MediaSourceEventTransport["listen"]>[0];

type SharedSourceTransport = {
	cleanup: () => void;
	handlers: Set<SourceEventHandler>;
	connections: Set<() => void>;
	idleTimer: ReturnType<typeof setTimeout> | null;
	idleSince: number | null;
};

type ServerTransportOptions = {
	onResumeFromIdle?: () => void;
};

// Keep recently unused streams alive briefly so route transitions can reuse
// them instead of opening another long-lived browser connection.
const SOURCE_TRANSPORT_IDLE_TIMEOUT_MS = 30_000;
const MAX_IDLE_SOURCE_TRANSPORTS = 2;
const INACTIVE_TRANSPORT: MediaSourceEventTransport = {
	listen: () => () => undefined,
};

type SourceTransportGlobal = typeof globalThis & {
	__solidImagerSharedSourceTransports?: Map<string, SharedSourceTransport>;
};

const sourceTransportGlobal = globalThis as SourceTransportGlobal;
const sharedSourceTransports =
	sourceTransportGlobal.__solidImagerSharedSourceTransports ??
	new Map<string, SharedSourceTransport>();
sourceTransportGlobal.__solidImagerSharedSourceTransports =
	sharedSourceTransports;

function evictOldestIdleSourceTransport(): void {
	let oldest: { id: string; transport: SharedSourceTransport } | undefined;
	for (const [id, transport] of sharedSourceTransports) {
		const idleSince = transport.idleSince;
		if (
			idleSince !== null &&
			(!oldest ||
				oldest.transport.idleSince === null ||
				idleSince < oldest.transport.idleSince)
		) {
			oldest = { id, transport };
		}
	}
	if (!oldest) {
		return;
	}
	if (oldest.transport.idleTimer) {
		clearTimeout(oldest.transport.idleTimer);
	}
	oldest.transport.cleanup();
	sharedSourceTransports.delete(oldest.id);
}

function invalidatePrefetchedMedia(
	queryClient: QueryClient,
	streamSourceId: string,
	event: SourceEvent,
) {
	let sourceId = streamSourceId === "*" ? undefined : streamSourceId;
	let mediaId: string | undefined;
	switch (event.event) {
		case "media-added":
		case "media-changed":
		case "media-deleted":
			sourceId ??= event.data.mediaSourceId;
			mediaId = event.data.mediaId;
			break;
		case "media-copied":
			sourceId ??= event.data.targetId;
			mediaId = event.data.mediaId;
			break;
		case "media-moved":
			sourceId ??=
				event.data.type === "source"
					? event.data.sourceId
					: event.data.targetId;
			mediaId = event.data.mediaId;
			break;
		default:
			return;
	}
	const inactive = { type: "inactive", refetchType: "none" } as const;
	void queryClient.invalidateQueries({
		...inactive,
		queryKey: mediaDetailsQueryKeys.all(),
		predicate: ({ queryKey }) =>
			(!sourceId || queryKey[1] === sourceId) &&
			(!mediaId || queryKey[2] === mediaId),
	});
	void queryClient.invalidateQueries({
		...inactive,
		queryKey: searchQueryKeys.all(),
	});
	void queryClient.invalidateQueries({
		...inactive,
		queryKey: sourceId
			? sourceMediaQueryKeys.forSource(sourceId)
			: sourceMediaQueryKeys.all(),
	});
}

export function createServerTransport(
	mediaSourceId: Accessor<string | undefined>,
	options: ServerTransportOptions = {},
): Accessor<MediaSourceEventTransport> {
	const location = useLocation();
	const queryClient = useQueryClient();
	const eligibleSourceId = createMemo(() => {
		const id = mediaSourceId();
		if (!id) return;
		const pathname = location().pathname;
		if (id === "*") {
			return pathname === "/search" || pathname === "/sources" ? id : undefined;
		}
		const sourcePath = `/sources/${id}`;
		return pathname === sourcePath || pathname.startsWith(`${sourcePath}/`)
			? id
			: undefined;
	});

	function listen(
		id: string,
		handler: SourceEventHandler,
		onConnected?: () => void,
	) {
		let shared = sharedSourceTransports.get(id);
		if (!shared) {
			while (
				[...sharedSourceTransports.values()].filter(
					(transport) => transport.idleSince !== null,
				).length >= MAX_IDLE_SOURCE_TRANSPORTS
			) {
				evictOldestIdleSourceTransport();
			}
			const handlers = new Set<SourceEventHandler>();
			const connections = new Set<() => void>();
			const transport = createSourceEventTransport(
				() => id,
				(sourceId, signal) => orpc.sources.events({ id: sourceId }, { signal }),
				(err, retryCount, delay) => {
					console.error(
						{ err, retryCount, delay },
						"Event stream error, retrying",
					);
				},
			);
			shared = {
				handlers,
				connections,
				idleTimer: null,
				cleanup: transport.listen(
					(event) => {
						invalidatePrefetchedMedia(queryClient, id, event);
						for (const listener of handlers) {
							try {
								listener(event);
							} catch (err) {
								console.error({ err }, "Source event listener failed");
							}
						}
					},
					() => {
						for (const connected of connections) connected();
					},
				),
				idleSince: null,
			};
			sharedSourceTransports.set(id, shared);
		}

		const isResumingFromIdle = shared.idleSince !== null;
		if (shared.idleTimer) {
			clearTimeout(shared.idleTimer);
			shared.idleTimer = null;
		}
		shared.idleSince = null;
		shared.handlers.add(handler);
		if (onConnected) {
			shared.connections.add(onConnected);
			if (isResumingFromIdle) onConnected();
		}
		if (isResumingFromIdle) {
			options.onResumeFromIdle?.();
		}
		let isListening = true;
		return () => {
			if (!isListening) {
				return;
			}
			isListening = false;
			shared.handlers.delete(handler);
			if (onConnected) shared.connections.delete(onConnected);
			if (shared.handlers.size === 0) {
				shared.idleSince = Date.now();
				shared.idleTimer = setTimeout(() => {
					if (shared.handlers.size === 0) {
						shared.cleanup();
						sharedSourceTransports.delete(id);
						shared.idleSince = null;
					}
				}, SOURCE_TRANSPORT_IDLE_TIMEOUT_MS);
			}
		};
	}

	return createMemo<MediaSourceEventTransport>(() => {
		const id = eligibleSourceId();
		return id
			? { listen: (handler, onConnected) => listen(id, handler, onConnected) }
			: INACTIVE_TRANSPORT;
	});
}

export function useMediaSourceEvents(
	mediaSourceId: Accessor<string | undefined>,
	options: MediaSourceEventsOptions = {},
): void {
	const transport = createServerTransport(mediaSourceId);

	useMediaSourceEventsShared(
		merge(options, {
			get transport() {
				return transport();
			},
		}),
	);
}
