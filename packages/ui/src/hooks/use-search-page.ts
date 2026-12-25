import type { Character } from "@solid-imager/core/characters";
import type { Ip } from "@solid-imager/core/ips";
import type { Author } from "@solid-imager/core/authors";
import type {
	MediaSearchRequest,
	MediaSearchResponse,
	SimilarMediaSearchResponse,
} from "@solid-imager/core/media";
import type { Project } from "@solid-imager/core/projects";
import {
	DEFAULT_SIMILARITY_TOP_K,
	type SimilarityModel,
	type SimilarityScope,
	type SemanticSearchRequest,
} from "@solid-imager/core/search";
import type { SafeMediaSource } from "@solid-imager/core/sources";
import type { TagResponse } from "@solid-imager/core/tags";
import {
	useInfiniteQuery,
	useQuery,
	type QueryOptions,
	type InfiniteData,
	useQueryClient,
} from "@tanstack/solid-query";
import {
	type Accessor,
	createMemo,
	createSignal,
	isHydrating,
	onCleanup,
	untrack,
} from "solid-js";
import { isServer } from "@solidjs/web";
import { buildSearchResultsQueryOptions } from "../query-options";
import {
	type MediaSearchPage,
	sameMediaResultsOptions,
	searchQueryKeys,
} from "../query-options/search-query";
import { useInitialSearch } from "../search/search-initial-state";
import { type QueryUiState, toQueryUiState } from "../shared/query-state";
import { observeInfiniteQuery } from "../utils/observe-query";
import {
	createInfiniteMediaResults,
	createMatchedRegionLookup,
} from "./infinite-media-results";
import { observePageBoundary } from "./observe-page-boundary";
import { scrollToPosition, useScrollRestoration } from "./scroll-container";

const DEFAULT_GC_TIME = 1000 * 60 * 5;
const DEFAULT_REFRESH_DEBOUNCE_MS = 0;

export type SearchPageFilterData = {
	requestTags?: () => void;
	requestFilters?: () => void;
	tags: TagResponse[] | undefined;
	projects: Project[] | undefined;
	ips: Ip[] | undefined;
	characters: Character[] | undefined;
	authors: Author[] | undefined;
};

type QueryOptionsFor<TData> = QueryOptions<TData> & {
	initialData?: undefined;
};

export type SearchPageQueryOptions = {
	tags: () => QueryOptionsFor<TagResponse[]>;
	sources: () => QueryOptionsFor<SafeMediaSource[]>;
	projects: () => QueryOptionsFor<Project[]>;
	ips: () => QueryOptionsFor<Ip[]>;
	characters: () => QueryOptionsFor<Character[]>;
	authors: () => QueryOptionsFor<Author[]>;
};

export interface UseSearchPageOptions {
	similarityModel?: () => SimilarityModel;
	similarityScope?: () => SimilarityScope;
	semanticQuery?: () => string;
	searchSemantic?: (
		input: SemanticSearchRequest,
		signal?: AbortSignal,
	) => Promise<SimilarMediaSearchResponse>;
	searchMedia: (
		sourceId: string | undefined,
		params: MediaSearchRequest,
		signal?: AbortSignal,
	) => Promise<MediaSearchResponse>;
	searchSimilar?: (
		input: {
			model?: SimilarityModel;
			scope?: SimilarityScope;
			anchorMediaId?: string;
			anchorRegionId?: string;
			mediaSourceId?: string;
			topK: number;
			limit: number;
			offset: number;
		},
		signal?: AbortSignal,
	) => Promise<SimilarMediaSearchResponse>;
	queries: SearchPageQueryOptions;
	selectedSource: () => string | null | undefined;
	getSearchCondition: () => MediaSearchRequest["condition"];
	sortBy: () => MediaSearchRequest["sort"];
	sortOrder: () => "asc" | "desc";
	limit: () => number;
	scrollY: () => number;
	setScrollY: (y: number, historyEntryKey?: string) => void;
	setOffset: (o: number) => void;
	mode?: () => "simple" | "pro";
	similarityAnchorMediaId?: () => string | null;
	similarityAnchorRegionId?: () => string | null;
	similarityTopK?: () => number;
	gcTime?: number;
	refreshDebounceMs?: number;
	isSearchStateRestored?: Accessor<boolean>;
	commitSearchHistory?: () => void;
	historyEntryKey?: Accessor<string | undefined>;
	enableVirtualization?: boolean;
	scrollContainerSelector?: string;
}

export interface UseSearchPageResult {
	searchResultQuery: Accessor<
		Pick<
			ReturnType<typeof useInfiniteQuery<MediaSearchResponse>>,
			"hasNextPage" | "isFetchNextPageError" | "refetch"
		>
	>;
	searchResults: () => MediaSearchResponse["media"];
	resultsCurrent: () => boolean;
	hasData: () => boolean;
	totalCount: () => number | undefined;
	fetchNextPage: () => Promise<unknown>;
	isFetchingNextPage: () => boolean;
	contentState: () => QueryUiState<MediaSearchResponse["media"]>;
	filterStates: {
		tags: () => QueryUiState<TagResponse[]>;
		sources: () => QueryUiState<SafeMediaSource[]>;
		projects: () => QueryUiState<Project[]>;
		ips: () => QueryUiState<Ip[]>;
		characters: () => QueryUiState<Character[]>;
		authors: () => QueryUiState<Author[]>;
	};
	filterData: SearchPageFilterData;
	sources: () => SafeMediaSource[] | undefined;
	getSourceRootPath: (mediaSourceId: string) => string | undefined;
	getMatchedRegionId: (mediaId: string) => string | undefined;
	isRestored: () => boolean;
	handleSearch: () => void;
	retryFilters: () => Promise<void>;
	refreshSearchResults: () => void;
	loadMoreRef: () => HTMLDivElement | undefined;
	setLoadMoreRef: (el: HTMLDivElement | undefined) => void;
	conditionKey: () => string;
}

export function useSearchPage(
	options: UseSearchPageOptions,
): UseSearchPageResult {
	const {
		searchMedia,
		queries,
		selectedSource,
		getSearchCondition,
		sortBy,
		sortOrder,
		limit,
		scrollY,
		setScrollY,
		setOffset,
		mode = () => "simple",
		similarityAnchorMediaId = () => null,
		similarityAnchorRegionId = () => null,
		similarityTopK = () => DEFAULT_SIMILARITY_TOP_K,
		gcTime = DEFAULT_GC_TIME,
		refreshDebounceMs = DEFAULT_REFRESH_DEBOUNCE_MS,
		isSearchStateRestored = () => true,
		commitSearchHistory,
		historyEntryKey,
		enableVirtualization = false,
	} = options;
	const queryClient = useQueryClient();
	const initialSearch = untrack(() => useInitialSearch()?.initial());
	const tagsQueryKey = queries.tags().queryKey;
	const sourcesQueryKey = queries.sources().queryKey;
	const projectsQueryKey = queries.projects().queryKey;
	const ipsQueryKey = queries.ips().queryKey;
	const charactersQueryKey = queries.characters().queryKey;
	const authorsQueryKey = queries.authors().queryKey;

	const [filtersRequested, setFiltersRequested] = createSignal(false);
	const [tagsRequested, setTagsRequested] = createSignal(false);
	const tags = useQuery<TagResponse[]>(() => ({
		...queries.tags(),
		enabled: !isServer && tagsRequested(),
	}));
	const sources = useQuery<SafeMediaSource[]>(() => ({
		...queries.sources(),
		enabled: !isServer,
	}));
	const allProjects = useQuery<Project[]>(() => ({
		...queries.projects(),
		enabled: !isServer && filtersRequested(),
	}));
	const allIps = useQuery<Ip[]>(() => ({
		...queries.ips(),
		enabled: !isServer && filtersRequested(),
	}));
	const allCharacters = useQuery<Character[]>(() => ({
		...queries.characters(),
		enabled: !isServer && filtersRequested(),
	}));
	const allAuthors = useQuery<Author[]>(() => ({
		...queries.authors(),
		enabled: !isServer && filtersRequested(),
	}));
	const [tagsData, setTagsData] = createSignal<TagResponse[] | undefined>();
	const [sourcesData, setSourcesData] = createSignal<
		SafeMediaSource[] | undefined
	>(
		initialSearch
			? queryClient.getQueryData<SafeMediaSource[]>(sourcesQueryKey)
			: undefined,
	);
	const [projectsData, setProjectsData] = createSignal<Project[] | undefined>();
	const [ipsData, setIpsData] = createSignal<Ip[] | undefined>();
	const [charactersData, setCharactersData] = createSignal<
		Character[] | undefined
	>();
	const [authorsData, setAuthorsData] = createSignal<Author[] | undefined>();

	createEffect(
		() => tags.dataUpdatedAt,
		() => {
			setTagsData(queryClient.getQueryData<TagResponse[]>(tagsQueryKey));
		},
	);
	createEffect(
		() => sources.dataUpdatedAt,
		() => {
			setSourcesData(
				queryClient.getQueryData<SafeMediaSource[]>(sourcesQueryKey),
			);
		},
	);
	createEffect(
		() => allProjects.dataUpdatedAt,
		() => {
			setProjectsData(queryClient.getQueryData<Project[]>(projectsQueryKey));
		},
	);
	createEffect(
		() => allIps.dataUpdatedAt,
		() => {
			setIpsData(queryClient.getQueryData<Ip[]>(ipsQueryKey));
		},
	);
	createEffect(
		() => allCharacters.dataUpdatedAt,
		() => {
			setCharactersData(
				queryClient.getQueryData<Character[]>(charactersQueryKey),
			);
		},
	);
	createEffect(
		() => allAuthors.dataUpdatedAt,
		() => {
			setAuthorsData(queryClient.getQueryData<Author[]>(authorsQueryKey));
		},
	);

	const conditionKey = createMemo(() =>
		JSON.stringify(getSearchCondition() ?? null),
	);

	const searchResultQueryOptions = createMemo(
		() => {
			return buildSearchResultsQueryOptions({
				mode: mode(),
				sourceId: selectedSource() || undefined,
				condition: getSearchCondition(),
				conditionKey: conditionKey(),
				sort: sortBy(),
				order: sortOrder(),
				limit: limit(),
				similarityAnchorMediaId: similarityAnchorMediaId(),
				similarityAnchorRegionId: similarityAnchorRegionId(),
				similarityTopK: similarityTopK(),
				similarityModel: options.similarityModel?.(),
				similarityScope: options.similarityScope?.(),
				semanticQuery: options.semanticQuery?.(),
				searchSemantic: options.searchSemantic,
				searchMedia,
				searchSimilar: options.searchSimilar,
				enabled: !isServer && isSearchStateRestored(),
				gcTime,
			});
		},
		{ equals: sameMediaResultsOptions },
	);
	// Search renders committed cache entries and keeps its own loading UI. Use
	// the observer on the client so history updates don't restart a suspense projection.
	const searchResultQuery = (() => {
		if (isServer || isHydrating()) {
			const hydrated = useInfiniteQuery(searchResultQueryOptions);
			return () => hydrated;
		}
		return observeInfiniteQuery<
			MediaSearchResponse,
			Error,
			InfiniteData<MediaSearchResponse>,
			ReturnType<typeof searchQueryKeys.results>,
			MediaSearchPage
		>(queryClient, searchResultQueryOptions);
	})();
	const results = createInfiniteMediaResults(
		queryClient,
		searchResultQueryOptions,
		searchResultQuery,
		{
			hasInitialData: () => initialSearch !== undefined,
			isRestored: isSearchStateRestored,
		},
	);
	const searchResultData = results.data;
	const searchResults = results.results;
	const arrayState = <T>(
		query: {
			data: T[] | undefined;
			error: unknown;
			status: "pending" | "error" | "success";
			fetchStatus: "idle" | "fetching" | "paused";
		},
		data: () => T[] | undefined,
	) =>
		toQueryUiState(
			{
				data: data(),
				error: query.error,
				status: query.status,
				fetchStatus: query.fetchStatus,
			},
			{ isEmpty: (items) => items.length === 0 },
		);
	const retryFilters = async () => {
		await Promise.all([
			tagsRequested() && tags.refetch(),
			sources.refetch(),
			allProjects.refetch(),
			allIps.refetch(),
			allCharacters.refetch(),
			allAuthors.refetch(),
		]);
	};

	const getMatchedRegionId = createMatchedRegionLookup(searchResultData);

	const getSourceRootPath = (mediaSourceId: string) => {
		const source = sourcesData()?.find((item) => item.id === mediaSourceId);
		if (source?.type !== "local") {
			return undefined;
		}
		const connectionInfo = source.connectionInfo as { path?: string };
		return connectionInfo.path;
	};

	const [refreshTimer, setRefreshTimer] = createSignal<ReturnType<
		typeof setTimeout
	> | null>(null);

	const refreshSearchResults = () => {
		const timer = refreshTimer();
		if (timer) {
			clearTimeout(timer);
		}
		if (refreshDebounceMs <= 0) {
			// Refetching the observer targets its current exact query key. Do not
			// invalidate cached results for other sources, modes, or conditions.
			results.refresh();
			setRefreshTimer(null);
			return;
		}
		setRefreshTimer(
			setTimeout(() => {
				results.refresh();
				setRefreshTimer(null);
			}, refreshDebounceMs),
		);
	};

	const isRestored = useScrollRestoration({
		restoreKey: () => historyEntryKey?.() ?? "search",
		getPosition: () => scrollY(),
		setPosition: (key, position) => {
			setScrollY(position, historyEntryKey ? key : undefined);
		},
		isReady: () => isSearchStateRestored() && results.current(),
		hasNextPage: () => searchResultQuery().hasNextPage,
		isFetchingNextPage: results.isFetchingNextPage,
		fetchNextPage: results.fetchNextPage,
		scrollContainerSelector: options.scrollContainerSelector,
	});

	onCleanup(() => {
		const timer = refreshTimer();
		if (timer) {
			clearTimeout(timer);
		}
	});

	const handleSearch = () => {
		const previous = historyEntryKey?.();
		setOffset(0);
		commitSearchHistory?.();
		const current = historyEntryKey?.();
		setScrollY(0, current);
		// On push, restoration saves the outgoing offset before scrolling to zero.
		if (previous === current)
			scrollToPosition(options.scrollContainerSelector, 0);
	};

	const [loadMoreRef, setLoadMoreRef] = createSignal<
		HTMLDivElement | undefined
	>(undefined);

	observePageBoundary({
		target: loadMoreRef,
		enabled: () =>
			!enableVirtualization &&
			isSearchStateRestored() &&
			searchResultQuery().hasNextPage &&
			!results.isFetchingNextPage() &&
			searchResultQuery().fetchStatus === "idle" &&
			!searchResultQuery().isFetchNextPageError,
		rootMargin: "2400px",
		load: results.fetchNextPage,
	});

	return {
		searchResultQuery,
		searchResults,
		// Previous results stay mounted during a filter change, but must not be
		// treated as the completed result of the new search.
		resultsCurrent: results.current,
		hasData: () => searchResultData() !== undefined,
		totalCount: () => searchResultData()?.pages[0]?.total,
		fetchNextPage: results.fetchNextPage,
		isFetchingNextPage: results.isFetchingNextPage,
		contentState: results.contentState,
		filterStates: {
			tags: () => arrayState(tags, tagsData),
			sources: () => arrayState(sources, sourcesData),
			projects: () => arrayState(allProjects, projectsData),
			ips: () => arrayState(allIps, ipsData),
			characters: () => arrayState(allCharacters, charactersData),
			authors: () => arrayState(allAuthors, authorsData),
		},
		filterData: {
			requestTags: () => setTagsRequested(true),
			requestFilters: () => setFiltersRequested(true),
			get tags() {
				return tagsData();
			},
			get projects() {
				return projectsData();
			},
			get ips() {
				return ipsData();
			},
			get characters() {
				return charactersData();
			},
			get authors() {
				return authorsData();
			},
		},
		sources: sourcesData,
		getSourceRootPath,
		getMatchedRegionId,
		isRestored,
		handleSearch,
		retryFilters,
		refreshSearchResults,
		loadMoreRef,
		setLoadMoreRef,
		conditionKey,
	};
}

import { createEffect } from "solid-js";
