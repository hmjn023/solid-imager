import { t } from "@solid-imager/i18n";
import type {
	Media,
	MediaDetails,
	MediaSafe,
	MediaSearchResponse,
	RelatedMediaResponse,
} from "@solid-imager/core/media";
import type {
	MediaChangedEvent,
	MediaDeletedEvent,
	ThumbnailGeneratedEvent,
} from "@solid-imager/core/events";
import {
	type InfiniteData,
	type QueryClient,
	useQuery,
	useQueryClient,
} from "@tanstack/solid-query";
import {
	createEffect,
	createMemo,
	createProjection,
	snapshot,
	createSignal,
	Match,
	Show,
	Switch,
	untrack,
} from "solid-js";
import {
	ErrorState,
	OfflineState,
	QueryStatus,
} from "../primitives/async-state";
import { useMediaSourceEvents } from "../hooks/use-media-source-events";
import {
	MediaDetailStatusContext,
	MediaDetailToolbar,
} from "../media/media-detail-layout";
import { readQueryData, toQueryUiState } from "../shared/query-state";
import {
	relatedMediaQueryKeys,
	searchQueryKeys,
	sourceMediaQueryKeys,
} from "../query-options";
import type {
	MediaDetailDataRenderProps,
	MediaDetailScreenProps,
} from "./media-detail-screen.types";

function toDateValue(value: Date | string | number): Date {
	return value instanceof Date ? value : new Date(value);
}

function toPlaceholderMediaDetails(item: Media | MediaSafe): MediaDetails {
	return {
		id: item.id,
		mediaSourceId: item.mediaSourceId,
		filePath: "filePath" in item ? item.filePath : "",
		fileName: item.fileName,
		mediaType: item.mediaType,
		width: item.width,
		height: item.height,
		fileSize: item.fileSize,
		description: item.description,
		createdAt: toDateValue(item.createdAt),
		modifiedAt: toDateValue(item.modifiedAt),
		indexedAt: toDateValue(item.indexedAt),
		status: item.status,
		activity: {
			rating: 0,
			favorite: false,
			viewCount: 0,
			lastViewedAt: null,
		},
		tags: [],
		generationInfo: null,
		authors: [],
		urls: [],
		characters: [],
		ips: [],
	};
}

function findItemInInfiniteCache(
	entries: ReadonlyArray<
		readonly [readonly unknown[], InfiniteData<MediaSearchResponse> | undefined]
	>,
	sourceId: string,
	mediaId: string,
): Media | undefined {
	for (const [, data] of entries) {
		if (!data || !Array.isArray(data.pages)) continue;
		for (const page of data.pages) {
			if (!page || !Array.isArray(page.media)) continue;
			const match = page.media.find(
				(item) => item.id === mediaId && item.mediaSourceId === sourceId,
			);
			if (match) return match;
		}
	}
	return undefined;
}

function findCachedMediaPlaceholder(
	queryClient: QueryClient,
	sourceId: string,
	mediaId: string,
): MediaDetails | undefined {
	const fromSource = findItemInInfiniteCache(
		queryClient.getQueriesData<InfiniteData<MediaSearchResponse>>({
			queryKey: sourceMediaQueryKeys.forSource(sourceId),
		}),
		sourceId,
		mediaId,
	);
	if (fromSource) return toPlaceholderMediaDetails(fromSource);

	const fromSearch = findItemInInfiniteCache(
		queryClient.getQueriesData<InfiniteData<MediaSearchResponse>>({
			queryKey: searchQueryKeys.all(),
		}),
		sourceId,
		mediaId,
	);
	if (fromSearch) return toPlaceholderMediaDetails(fromSearch);

	const relatedEntries = queryClient.getQueriesData<RelatedMediaResponse>({
		queryKey: ["relatedMedia"],
	});
	for (const [, data] of relatedEntries) {
		if (!data) continue;
		const lists = [data.items, data.recommendations];
		for (const list of lists) {
			if (!Array.isArray(list)) continue;
			const found = list.find(
				(entry) =>
					entry.media.id === mediaId &&
					entry.media.mediaSourceId === sourceId,
			);
			if (found) return toPlaceholderMediaDetails(found.media);
		}
	}
	return undefined;
}

export type MediaDetailScreenControllerProps = MediaDetailScreenProps & {
	renderData: (
		props: MediaDetailDataRenderProps,
	) => import("@solidjs/web").JSX.Element;
	renderPending: () => import("@solidjs/web").JSX.Element;
};

function MediaDetailScreenController(props: MediaDetailScreenControllerProps) {
	const queryClient = useQueryClient();
	const [previousMedia, setPreviousMedia] = createSignal<MediaDetails>();
	const mediaDetails = useQuery<MediaDetails>(() => ({
		...props.mediaDetailsQueryOptions(props.mediaSourceId(), props.mediaId()),
		// Solid Query calls the placeholder function without a previous-data argument.
		placeholderData: () =>
			findCachedMediaPlaceholder(
				queryClient,
				props.mediaSourceId(),
				props.mediaId(),
			) ?? untrack(previousMedia),
	}));
	const state = createMemo(() => toQueryUiState(mediaDetails));
	createEffect(
		() => {
			if (mediaDetails.isPlaceholderData) return undefined;
			const media = state().data;
			return media?.id === props.mediaId() &&
				media.mediaSourceId === props.mediaSourceId()
				? media
				: undefined;
		},
		(media) => {
			// Query compares placeholder fields outside the Solid tracking scope.
			if (media) untrack(() => setPreviousMedia(snapshot(media)));
		},
	);
	const errorMessage = () => {
		const error = state().error;
		return error instanceof Error
			? error.message
			: t("mediaDetailScreenCore.failedToLoadMediaDetails");
	};

	const invalidateMedia = async (
		mediaId: string,
		sourceId = props.mediaSourceId(),
	) => {
		await Promise.all([
			queryClient.invalidateQueries({
				queryKey: props.mediaDetailsQueryOptions(sourceId, mediaId).queryKey,
			}),
			queryClient.invalidateQueries({
				queryKey: relatedMediaQueryKeys.detail(sourceId, mediaId),
			}),
		]);
		if (mediaId === props.mediaId()) await props.onAdditionalInvalidate?.();
	};
	const handleUpdate = () => invalidateMedia(props.mediaId());
	const matchesCurrentPath = (filePath: string) => {
		const media = readQueryData(mediaDetails);
		return media?.id === props.mediaId() && media.filePath === filePath;
	};

	useMediaSourceEvents({
		get transport() {
			return props.transport;
		},
		onMediaDeleted: (data: MediaDeletedEvent) => {
			if (data.mediaId) void invalidateMedia(data.mediaId);
			else if (matchesCurrentPath(data.filePath)) void handleUpdate();
		},
		onMediaChanged: (data: MediaChangedEvent) => {
			if (data.mediaId) void invalidateMedia(data.mediaId);
			else if (matchesCurrentPath(data.filePath)) void handleUpdate();
		},
		onThumbnailGenerated: (data: ThumbnailGeneratedEvent) => {
			void invalidateMedia(data.mediaId);
		},
	});

	const navigateBack = () => {
		if (typeof window !== "undefined") {
			window.history.back();
		}
	};

	const renderInlineStatus = () => (
		<Show when={state().data !== undefined}>
			<QueryStatus
				class="[&_output]:text-xs"
				fetchState={state().fetchState}
				hasData
				hideWhenIdle
				offlineLabel={t("sourceMediaScreen.offlineShowingSavedData")}
				updatingLabel={t("mediaDetailScreenCore.updatingMediaDetails")}
			/>
		</Show>
	);

	return (
		<MediaDetailStatusContext value={renderInlineStatus}>
			<Switch>
				<Match when={state().phase === "data"}>
					<Show when={state().data}>
						{(data) => {
							const details = createProjection(() => data());
							return props.renderData({
								details,
								isPlaceholder: () => mediaDetails.isPlaceholderData,
								isUpdating: () =>
									mediaDetails.isRefetching || mediaDetails.isPlaceholderData,
								isTransitioning: () =>
									details.id !== props.mediaId() ||
									details.mediaSourceId !== props.mediaSourceId(),
								onUpdate: handleUpdate,
								get sourceRootPath() {
									return props.sourceRootPath;
								},
							});
						}}
					</Show>
				</Match>
				<Match when={state().phase === "offline"}>
					<MediaDetailToolbar
						hideNavigation
						onBack={navigateBack}
						title={t("asyncState.youAreOffline")}
					/>
					<div class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
						<OfflineState
							description={t(
								"mediaDetailScreenCore.reloadMediaDetailsWhenYourConnectionReturns",
							)}
							headingLevel={2}
							onRetry={() => mediaDetails.refetch().then(() => undefined)}
						/>
					</div>
				</Match>
				<Match when={state().phase === "error"}>
					<MediaDetailToolbar
						hideNavigation
						onBack={navigateBack}
						title={t("mediaDetailScreenCore.couldNotLoadMediaDetails")}
					/>
					<div class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
						<ErrorState
							description={errorMessage()}
							headingLevel={2}
							onRetry={() => mediaDetails.refetch().then(() => undefined)}
							title={t("mediaDetailScreenCore.couldNotLoadMediaDetails")}
						/>
					</div>
				</Match>
				<Match when={state().phase === "pending"}>
					{props.renderPending()}
				</Match>
			</Switch>
		</MediaDetailStatusContext>
	);
}

export { MediaDetailScreenController };
