import { t } from "@solid-imager/i18n";
import {
	allJobsCompletedEventSchema,
	type SourceEvent,
	sourceSyncStatusEventSchema,
	watcherErrorEventSchema,
} from "@solid-imager/core/events";
import type { QueryClient, QueryKey } from "@tanstack/solid-query";
import { createEffect, type Accessor } from "solid-js";
import { isServer } from "@solidjs/web";
import { toast } from "../primitives/toast";

export type RawEventHandler = (event: SourceEvent) => void;

/**
 * Platform-specific event transport registration.
 * Implementations must subscribe to the relevant events and call `handler`
 * with the raw event name and payload for every incoming event.
 * The returned cleanup function must cancel all subscriptions.
 */
export type RegisterEvents = (handler: RawEventHandler) => () => void;

export type UseSourcesEventsOptions = {
	registerEvents?: RegisterEvents;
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

			const cleanup = registerEvents((event) => {
				const activeSourceIds = new Set(options.sourceIds());

				switch (event.event) {
					case "all-jobs-completed": {
						const result = allJobsCompletedEventSchema.safeParse(event.data);
						if (!result.success) {
							console.warn(
								"[useSourcesEvents] Invalid all-jobs-completed payload:",
								result.error,
							);
							return;
						}
						if (
							result.data.mediaSourceId &&
							!activeSourceIds.has(result.data.mediaSourceId)
						) {
							return;
						}
						void options.queryClient.invalidateQueries({
							queryKey: options.queryKey,
						});
						break;
					}
					case "media-added":
					case "media-deleted":
					case "media-copied":
					case "media-moved":
						void options.queryClient.invalidateQueries({
							queryKey: options.queryKey,
						});
						break;
					case "watcher-error": {
						const result = watcherErrorEventSchema.safeParse(event.data);
						if (!result.success) {
							console.warn(
								"[useSourcesEvents] Invalid watcher-error payload:",
								result.error,
							);
							return;
						}
						if (
							result.data.mediaSourceId &&
							!activeSourceIds.has(result.data.mediaSourceId)
						) {
							return;
						}
						toast.error(
							t("useSourcesEvents.watcherErrorForValueValue", {
								value0: String(
									result.data.mediaSourceId?.slice(0, 4) ??
										t("useSourcesEvents.unknown"),
								),
								value1: String(result.data.error || t("feedback.unknownError")),
							}),
						);
						break;
					}
					case "source-sync-status": {
						const result = sourceSyncStatusEventSchema.safeParse(event.data);
						if (!result.success) {
							console.warn(
								"[useSourcesEvents] Invalid source-sync-status payload:",
								result.error,
							);
							return;
						}
						if (!activeSourceIds.has(result.data.mediaSourceId)) {
							return;
						}
						void options.queryClient.invalidateQueries({
							queryKey: options.queryKey,
						});
						if (result.data.status === "error") {
							toast.error(
								result.data.message ??
									t("useSourcesEvents.sourceSyncFailedForValue", {
										value0: String(result.data.mediaSourceId.slice(0, 8)),
									}),
							);
						}
						break;
					}
					default:
						break;
				}
			});

			return cleanup;
		},
	);
}
