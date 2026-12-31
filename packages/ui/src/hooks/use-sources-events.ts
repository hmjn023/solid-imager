import { throttle } from "@solid-primitives/scheduled";
import { t } from "@solid-imager/i18n";
import {
	allJobsCompletedEventSchema,
	type SourceEvent,
	type SourceSyncStatusEvent,
	sourceSyncStatusEventSchema,
	watcherErrorEventSchema,
} from "@solid-imager/core/events";
import type { QueryClient, QueryKey } from "@tanstack/solid-query";
import { type } from "arktype";
import { createEffect, type Accessor } from "solid-js";
import { isServer } from "@solidjs/web";
import { toast } from "../primitives/toast";

import { sourceSyncError } from "../shared/source-sync-error";
export type RawEventHandler = (event: SourceEvent) => void;

/**
 * Platform-specific event transport registration.
 * Implementations must subscribe to the relevant events and call `handler`
 * with the raw event name and payload for every incoming event.
 * The returned cleanup function must cancel all subscriptions.
 */
export type RegisterEvents = (
	handler: RawEventHandler,
	onConnected?: () => void,
) => () => void;

export type UseSourcesEventsOptions = {
	registerEvents?: RegisterEvents;
	isManualSync?: (id: string) => boolean;
	onConnected?: () => void;
	onStatus?: (event: SourceSyncStatusEvent) => void;
	sourceIds: Accessor<string[]>;
	queryClient: QueryClient;
	queryKey: QueryKey;
};

export function useSourcesEvents(options: UseSourcesEventsOptions): void {
	createEffect(
		() => (isServer ? undefined : options.registerEvents),
		(registerEvents) => {
			if (!registerEvents) {
				return;
			}

			// A transfer emits multiple source events. Refresh the counts once per
			// burst without delaying status updates or starving a continuous scan.
			const refreshSources = throttle(() => {
				void options.queryClient.invalidateQueries({
					queryKey: options.queryKey,
				});
			}, 300);
			const cleanup = registerEvents((event) => {
				const activeSourceIds = new Set(options.sourceIds());

				switch (event.event) {
					case "all-jobs-completed": {
						const result = allJobsCompletedEventSchema(event.data);
						if (result instanceof type.errors) {
							console.warn(
								"[useSourcesEvents] Invalid all-jobs-completed payload:",
								result.summary,
							);
							return;
						}
						if (
							result.mediaSourceId &&
							!activeSourceIds.has(result.mediaSourceId)
						) {
							return;
						}
						refreshSources();
						break;
					}
					case "media-added":
					case "media-deleted":
					case "media-copied":
					case "media-moved":
						refreshSources();
						break;
					case "watcher-error": {
						const result = watcherErrorEventSchema(event.data);
						if (result instanceof type.errors) {
							console.warn(
								"[useSourcesEvents] Invalid watcher-error payload:",
								result.summary,
							);
							return;
						}
						if (
							result.mediaSourceId &&
							!activeSourceIds.has(result.mediaSourceId)
						) {
							return;
						}
						toast.error(
							t("useSourcesEvents.watcherErrorForValueValue", {
								value0: String(
									result.mediaSourceId?.slice(0, 4) ??
										t("useSourcesEvents.unknown"),
								),
								value1: String(
									sourceSyncError(result.error) || t("feedback.unknownError"),
								),
							}),
						);
						break;
					}
					case "source-sync-status": {
						const result = sourceSyncStatusEventSchema(event.data);
						if (result instanceof type.errors) {
							console.warn(
								"[useSourcesEvents] Invalid source-sync-status payload:",
								result.summary,
							);
							return;
						}
						options.onStatus?.(result);
						if (result.progress) return;
						// A short initial scan can finish before the first list containing the new source arrives.
						if (!activeSourceIds.has(result.mediaSourceId)) {
							if (result.status !== "syncing") refreshSources();
							return;
						}
						refreshSources();
						if (
							result.status === "error" &&
							!options.isManualSync?.(result.mediaSourceId)
						) {
							toast.error(
								sourceSyncError(result.message) ??
									t("useSourcesEvents.sourceSyncFailedForValue", {
										value0: String(result.mediaSourceId.slice(0, 8)),
									}),
							);
						}
						break;
					}
					default:
						break;
				}
			}, options.onConnected);

			return () => {
				refreshSources.clear();
				cleanup();
			};
		},
	);
}
