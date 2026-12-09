import type { JobProgressEvent } from "@solid-imager/core/events";
import type { MediaSearchResponse } from "@solid-imager/core/media";
import { getErrorMessage } from "@solid-imager/core/utils";
import { t } from "@solid-imager/i18n";
import type { InfiniteData, QueryClient } from "@tanstack/solid-query";
import { createSignal, onCleanup } from "solid-js";
import {
	isSourceMediaResultsQueryKey,
	removeMediaFromInfiniteQueryData,
} from "../query-options";
import { toast } from "../primitives/toast";
import {
	type MediaSourceEventTransport,
	useMediaSourceEvents,
} from "./use-media-source-events";

const DEBOUNCE_DELAY_MS = 1000;
const MEDIA_REFRESH_DEBOUNCE_MS = 300;

export function useSourceMediaEventsAndSync(options: {
	sourceId: () => string | undefined;
	getTransport: () => MediaSourceEventTransport;
	queryClient: QueryClient;
	getMediaQueryData: () => InfiniteData<MediaSearchResponse> | undefined;
	refreshMediaQuery: () => void;
	syncMediaItems: (sourceId: string, ids: string[]) => Promise<unknown>;
	onThumbnailReady?: (mediaId: string) => void;
}) {
	const [isSyncingMedia, setIsSyncingMedia] = createSignal(false);
	const [jobProgress, setJobProgress] = createSignal<JobProgressEvent | null>(
		null,
	);
	const [mediaRefreshTimer, setMediaRefreshTimer] = createSignal<ReturnType<
		typeof setTimeout
	> | null>(null);
	const [addedCount, setAddedCount] = createSignal(0);
	const [debounceTimer, setDebounceTimer] = createSignal<ReturnType<
		typeof setTimeout
	> | null>(null);

	const scheduleMediaRefresh = () => {
		const timer = mediaRefreshTimer();
		if (timer) clearTimeout(timer);
		setMediaRefreshTimer(
			setTimeout(() => {
				options.refreshMediaQuery();
				setMediaRefreshTimer(null);
			}, MEDIA_REFRESH_DEBOUNCE_MS),
		);
	};

	onCleanup(() => {
		const timer = debounceTimer();
		if (timer) clearTimeout(timer);
		const refreshTimer = mediaRefreshTimer();
		if (refreshTimer) clearTimeout(refreshTimer);
	});

	useMediaSourceEvents({
		get transport() {
			return options.getTransport();
		},
		onMediaAdded: () => {
			setAddedCount((prev) => prev + 1);
			const timer = debounceTimer();
			if (timer) clearTimeout(timer);
			setDebounceTimer(
				setTimeout(() => {
					const count = addedCount();
					if (count > 0) {
						toast.success(
							t("useSourceMediaPage.valueNewMediaDetectedRefreshingList", {
								value0: String(count),
							}),
						);
						setAddedCount(0);
					}
					options.refreshMediaQuery();
				}, DEBOUNCE_DELAY_MS),
			);
		},
		onMediaDeleted: (data) => {
			const sourceId = options.sourceId();
			if (!sourceId) return;
			options.queryClient.setQueriesData<InfiniteData<MediaSearchResponse>>(
				{
					predicate: (query) =>
						isSourceMediaResultsQueryKey(query.queryKey, sourceId),
				},
				(previous) => removeMediaFromInfiniteQueryData(previous, data.mediaId),
			);
			scheduleMediaRefresh();
		},
		onMediaChanged: () => scheduleMediaRefresh(),
		onMediaCopied: () => scheduleMediaRefresh(),
		onMediaMoved: () => scheduleMediaRefresh(),
		onThumbnailGenerated: (data) => {
			options.onThumbnailReady?.(data.mediaId);
		},
		onAllJobsCompleted: (data) => {
			setJobProgress(null);
			toast.success(
				t("useSourceMediaPage.allJobsCompletedProcessedValue", {
					value0: String(data.processed ?? t("useSourceMediaPage.nA")),
				}),
			);
			options.refreshMediaQuery();
		},
		onWatcherError: (data) => {
			toast.error(
				t("useSourceMediaPage.watcherErrorValue", {
					value0: String(data.error || t("feedback.unknownError")),
				}),
			);
		},
	});

	const handleSyncLoadedMedia = async () => {
		const allPages = options.getMediaQueryData()?.pages;
		if (!allPages || isSyncingMedia()) return;
		const mediaIds = allPages.flatMap((page) => page.media).map((m) => m.id);
		if (mediaIds.length === 0) return;

		setIsSyncingMedia(true);
		toast.info(t("useSourceMediaPage.startingBatchSyncForLoadedMedia"));
		try {
			await options.syncMediaItems(options.sourceId() || "", mediaIds);
			toast.success(
				t("useSourceMediaPage.batchSyncCompletedForValueItems", {
					value0: String(mediaIds.length),
				}),
			);
			options.refreshMediaQuery();
		} catch (error) {
			toast.error(
				t("useSourceMediaPage.failedToBatchSyncValue", {
					value0: String(getErrorMessage(error)),
				}),
			);
		} finally {
			setIsSyncingMedia(false);
		}
	};

	const handleSyncSingleMedia = async (mediaId: string) => {
		toast.info(t("useSourceMediaPage.startingMetadataSync"));
		try {
			await options.syncMediaItems(options.sourceId() || "", [mediaId]);
			toast.success(t("useSourceMediaPage.metadataSyncedSuccessfully"));
			options.refreshMediaQuery();
		} catch (error) {
			toast.error(
				t("useSourceMediaPage.failedToSyncMetadataValue", {
					value0: String(getErrorMessage(error)),
				}),
			);
		}
	};

	return {
		isSyncingMedia,
		jobProgress,
		handleSyncLoadedMedia,
		handleSyncSingleMedia,
	};
}
