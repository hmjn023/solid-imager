import { getSearchConditionFromState } from "@solid-imager/core/search";
import { isServer } from "@solidjs/web";
import type { MediaSearchResponse } from "@solid-imager/core/media";
import { observeInfiniteQuery } from "../utils/observe-query";
import { useInfiniteQuery, type InfiniteData } from "@tanstack/solid-query";
import {
	createEffect,
	createMemo,
	createSignal,
	isHydrating,
	untrack,
} from "solid-js";
import {
	buildSourceMediaResultsQueryOptions,
	sourceMediaQueryKeys,
} from "../query-options";
import {
	type MediaSearchPage,
	sameMediaResultsOptions,
	SEARCH_COLLECTION_PAGE_SIZE,
} from "../query-options/search-query";
import {
	useInitialSearch,
	useRenderedSearchState,
} from "../search/search-initial-state";
import { getGlobalSimilarityActivation } from "../stores/search-store";
import {
	getScrollKey,
	getScrollPosition,
	setScrollPosition,
} from "../stores/source-scroll-store";
import { toast } from "../primitives/toast";
import {
	createInfiniteMediaResults,
	createMatchedRegionLookup,
} from "./infinite-media-results";
import { scrollToPosition, useScrollRestoration } from "./scroll-container";
import { useSourceMediaEventsAndSync } from "./source-media-events-sync";
import type {
	SourceMediaPageFilterData,
	UseSourceMediaPageOptions,
	UseSourceMediaPageResult,
} from "./source-media-page.types";
import { useSourceMediaUploadIntake } from "./source-media-upload-intake";
import { useMediaItemActions } from "./use-media-collection-actions";

export type {
	SourceMediaPageActions,
	SourceMediaPageFilterData,
	SourceMediaPagePresetClient,
	SourceMediaPageQueries,
	SourceMediaPageQueryStates,
	UploadOptions,
	UseSourceMediaPageOptions,
	UseSourceMediaPageResult,
} from "./source-media-page.types";

export const SOURCE_MEDIA_ITEMS_PER_PAGE = SEARCH_COLLECTION_PAGE_SIZE;

export function useSourceMediaPage(
	options: UseSourceMediaPageOptions,
): UseSourceMediaPageResult {
	const {
		mediaSourceId,
		queries,
		queryStates,
		actions,
		queryClient,
		presetClient,
		getSearchCondition,
		sortBy,
		sortOrder,
		itemsPerPage = SOURCE_MEDIA_ITEMS_PER_PAGE,
		onThumbnailReady,
		onViewJobs,
		isSearchStateRestored = () => true,
		commitSearchHistory,
		historyEntryKey,
		enableVirtualization = false,
	} = options;

	const navigateToJobs = () => {
		if (onViewJobs) {
			onViewJobs();
			return;
		}
		if (typeof window === "undefined") return;
		if (window.location.hash.startsWith("#/")) {
			window.location.hash = "#/jobs";
			return;
		}
		window.location.assign("/jobs");
	};

	const id = mediaSourceId;
	const initialSearch = useInitialSearch()?.initial;
	const state = useRenderedSearchState();
	const sourceActivation = untrack(getGlobalSimilarityActivation);

	const filterData = (): SourceMediaPageFilterData => ({
		requestTags: queries.requestTags,
		tags: queries.tags(),
		projects: queries.projects(),
		ips: queries.ips(),
		characters: queries.characters(),
		authors: queries.authors(),
	});

	const mediaQueryOptions = createMemo(
		() => {
			const initial = initialSearch?.()?.state;
			const condition = initial
				? getSearchConditionFromState(initial)
				: getSearchCondition();
			return buildSourceMediaResultsQueryOptions({
				similarityAnchorMediaId: state().similarityAnchorMediaId,
				similarityAnchorRegionId: state().similarityAnchorRegionId,
				similarityModel: state().similarityModel,
				similarityScope: state().similarityScope,
				searchSimilar: actions.searchSimilar,
				semanticQuery: state().semanticQuery,
				similarityTopK: state().similarityTopK,
				searchSemantic: actions.searchSemantic,
				sourceId: id(),
				condition,
				conditionKey: JSON.stringify(condition ?? null),
				sort: initial?.sortBy ?? sortBy(),
				order: initial?.sortOrder ?? sortOrder(),
				limit: itemsPerPage,
				searchMedia: actions.searchMedia,
				enabled:
					!isServer &&
					isSearchStateRestored() &&
					!!id() &&
					getGlobalSimilarityActivation() === sourceActivation,
			});
		},
		{ equals: sameMediaResultsOptions },
	);

	// Adopt server data during hydration. SPA navigation observes the cache
	// directly so history updates do not restart an async data projection.
	const mediaQuery = (() => {
		if (isServer || isHydrating()) {
			const hydrated = useInfiniteQuery(mediaQueryOptions);
			return () => hydrated;
		}
		return observeInfiniteQuery<
			MediaSearchResponse,
			Error,
			InfiniteData<MediaSearchResponse>,
			ReturnType<typeof sourceMediaQueryKeys.results>,
			MediaSearchPage
		>(queryClient, mediaQueryOptions);
	})();
	const results = createInfiniteMediaResults(
		queryClient,
		mediaQueryOptions,
		mediaQuery,
		{
			hasInitialData: () => initialSearch?.() !== undefined,
			isRestored: isSearchStateRestored,
		},
	);
	const mediaQueryData = results.data;
	const mediaResults = results.results;
	const getMatchedRegionId = createMatchedRegionLookup(mediaQueryData);

	const handleSearch = () => {
		const previous = historyEntryKey?.();
		commitSearchHistory?.();
		const current = historyEntryKey?.();
		const sourceId = id();
		if (sourceId) setScrollPosition(sourceId, 0, current);
		// On push, restoration saves the outgoing offset before scrolling to zero.
		if (previous === current)
			scrollToPosition(options.scrollContainerSelector, 0);
	};

	useScrollRestoration({
		restoreKey: () => {
			const sourceId = id();
			return sourceId ? getScrollKey(sourceId, historyEntryKey?.()) : undefined;
		},
		getPosition: (key) => getScrollPosition(key),
		setPosition: (key, position) => setScrollPosition(key, position),
		isReady: () => isSearchStateRestored() && results.current(),
		hasNextPage: () => mediaQuery().hasNextPage,
		isFetchingNextPage: results.isFetchingNextPage,
		fetchNextPage: results.fetchNextPage,
		get scrollContainerSelector() {
			return options.scrollContainerSelector;
		},
	});

	const [loadMoreRef, setLoadMoreRef] = createSignal<
		HTMLDivElement | undefined
	>(undefined);

	if (!enableVirtualization) {
		createEffect(
			() => {
				const el = loadMoreRef();
				if (
					!el ||
					!mediaQuery().hasNextPage ||
					results.isFetchingNextPage() ||
					mediaQuery().isFetchNextPageError
				) {
					return;
				}
				return { el, count: mediaResults().length };
			},
			(target) => {
				if (!target) return;
				const observer = new IntersectionObserver(
					(entries) => {
						if (
							entries[0]?.isIntersecting &&
							!mediaQuery().isFetchNextPageError
						) {
							void results.fetchNextPage();
						}
					},
					{ threshold: 0.5, rootMargin: "2400px" },
				);
				observer.observe(target.el);
				return () => observer.disconnect();
			},
		);
	}

	const [contextMenuMediaId, setContextMenuMediaId] = createSignal<
		string | null
	>(null);

	const eventsAndSync = useSourceMediaEventsAndSync({
		sourceId: id,
		getTransport: () => options.transport,
		queryClient,
		getMediaQueryData: mediaQueryData,
		refreshMediaQuery: results.refresh,
		syncMediaItems: actions.syncMediaItems,
		onThumbnailReady,
	});

	const uploadIntake = useSourceMediaUploadIntake({
		sourceId: id,
		actions,
		onUploaded: results.refresh,
		navigateToJobs,
	});

	const itemActions = useMediaItemActions({
		findMedia: (mediaId) => {
			const sourceId = id();
			if (!sourceId) return;
			return {
				id: mediaId,
				mediaSourceId: sourceId,
				fileName: mediaResults().find((media) => media.id === mediaId)
					?.fileName,
			};
		},
		operations: actions,
		notify: toast,
		onDeleted: results.refresh,
		onTransferred: (_media, targetSourceId) => {
			results.refresh();
			void queryClient.invalidateQueries({
				queryKey: sourceMediaQueryKeys.forSource(targetSourceId),
			});
		},
	});

	return {
		mediaSourceId: id,
		get mediaQuery() {
			return mediaQuery();
		},
		mediaResults,
		resultsCurrent: results.current,
		fetchNextPage: results.fetchNextPage,
		isFetchingNextPage: results.isFetchingNextPage,
		hasData: () => mediaQueryData() !== undefined,
		totalCount: () => mediaQueryData()?.pages[0]?.total,
		getMatchedRegionId,
		contentState: results.contentState,
		filterData,
		filterStates: queryStates,
		handleSearch,
		loadMoreRef,
		setLoadMoreRef,
		...uploadIntake,
		deleteDialogOpen: itemActions.isDeleteDialogOpen,
		setDeleteDialogOpen: itemActions.changeDeleteOpen,
		deleteFileName: () => itemActions.deleteTarget()?.fileName,
		isDeletingMedia: itemActions.isDeleteSubmitting,
		deleteError: itemActions.deleteError,
		moveCopyDialogOpen: itemActions.isMoveCopyDialogOpen,
		setMoveCopyDialogOpen: itemActions.changeCopyMoveOpen,
		moveCopyMode: itemActions.moveCopyMode,
		moveCopySourceId: () => itemActions.moveCopyTarget()?.mediaSourceId,
		isMoveCopySubmitting: itemActions.isMoveCopySubmitting,
		moveCopyError: itemActions.moveCopyError,
		contextMenuMediaId,
		setContextMenuMediaId,
		...eventsAndSync,
		presetClient,
		handleDelete: itemActions.openDelete,
		confirmDelete: itemActions.confirmDelete,
		handleCopyMove: itemActions.openCopyMove,
		handleConfirmCopyMove: itemActions.confirmCopyMove,
	};
}
