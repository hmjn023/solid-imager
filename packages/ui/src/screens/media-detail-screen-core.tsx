import { t } from "@solid-imager/i18n";
import type { MediaDetails } from "@solid-imager/core/media";
import type {
	MediaChangedEvent,
	MediaDeletedEvent,
	ThumbnailGeneratedEvent,
} from "@solid-imager/core/events";
import { useQuery, useQueryClient } from "@tanstack/solid-query";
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
import { relatedMediaQueryKeys } from "../query-options";
import {
	createPlaceholderResolver,
	findCachedMediaPlaceholder,
} from "./media-detail-placeholder";
import type {
	MediaDetailDataRenderProps,
	MediaDetailScreenProps,
} from "./media-detail-screen.types";

export { createPlaceholderResolver, findCachedMediaPlaceholder };

export type MediaDetailScreenControllerProps = MediaDetailScreenProps & {
	renderData: (
		props: MediaDetailDataRenderProps,
	) => import("@solidjs/web").JSX.Element;
	renderPending: () => import("@solidjs/web").JSX.Element;
};

function MediaDetailScreenController(props: MediaDetailScreenControllerProps) {
	const queryClient = useQueryClient();
	const resolvePlaceholder = createPlaceholderResolver(queryClient);
	const [previousMedia, setPreviousMedia] = createSignal<MediaDetails>();
	const mediaDetails = useQuery<MediaDetails>(() => {
		const sourceId = props.mediaSourceId();
		const mediaId = props.mediaId();
		return {
			...props.mediaDetailsQueryOptions(sourceId, mediaId),
			// Use a list item on first entry. During navigation keep the resolved
			// record inert until the next details arrive, avoiding an intermediate
			// editor and a second render from an incomplete list record.
			placeholderData: () =>
				untrack(previousMedia) ?? resolvePlaceholder(sourceId, mediaId),
		};
	});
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
