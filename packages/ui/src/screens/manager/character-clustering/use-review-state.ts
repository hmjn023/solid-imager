import type {
	ClusteringGroupsRequest,
	ClusteringGroupsResponse,
	ClusteringMediaRequest,
	ClusteringMediaResponse,
	ClusteringRunSummary,
} from "@solid-imager/core/characters";
import {
	type InfiniteData,
	type QueryKey,
	useQueryClient,
} from "@tanstack/solid-query";
import { createEffect, createMemo, createSignal, untrack } from "solid-js";
import { readQueryData } from "../../../shared/query-state";
import {
	observeInfiniteQuery,
	useObservedQuery,
} from "../../../utils/observe-query";
import {
	GROUPS_PAGE_SIZE,
	IMAGES_PAGE_SIZE,
	nextGroupOffset,
	nextMediaOffset,
	readClusteringPreference,
	writeClusteringPreference,
} from "./helpers";
import type {
	CharacterClusteringReviewActions,
	CharacterClusteringView,
} from "./types";

export function useClusteringReviewState(
	getActions: () => CharacterClusteringReviewActions,
) {
	const queryClient = useQueryClient();
	const [chosenRun, setChosenRun] = createSignal(
		readClusteringPreference("run"),
	);
	const [chosenComparison, setChosenComparison] = createSignal(
		readClusteringPreference("comparison"),
	);
	const [view, setView] = createSignal<CharacterClusteringView>(
		readClusteringPreference("view") === "noise" ? "noise" : "groups",
	);
	const [query, setQuery] = createSignal("");
	const [appliedQuery, setAppliedQuery] = createSignal("");
	const [sort, setSort] = createSignal<ClusteringGroupsRequest["sort"]>("size");
	const [detailId, setDetailId] = createSignal<number | null>(null);
	const [detailOrder, setDetailOrder] =
		createSignal<ClusteringMediaRequest["order"]>("weak");
	const [large, setLarge] = createSignal(false);

	const runs = useObservedQuery<ClusteringRunSummary[]>(() => ({
		queryKey: ["character-clustering", "runs"],
		queryFn: getActions().listRuns,
		staleTime: 30_000,
	}));
	// Read resource-backed data only after its initial pending phase; keep controls mounted.
	const runsData = () => (runs().isPending ? undefined : readQueryData(runs()));
	const current = createMemo(
		() =>
			runsData()?.find((run) => run.id === chosenRun()) ??
			runsData()?.find((run) => run.implementation === "typescript") ??
			runsData()?.[0],
	);
	const comparisonOptions = createMemo(() =>
		(runsData() ?? []).filter(
			(run) => run.id !== current()?.id && run.cohortId === current()?.cohortId,
		),
	);
	const comparison = createMemo(() =>
		comparisonOptions().find((run) => run.id === chosenComparison()),
	);
	const runId = () => current()?.id ?? "";

	createEffect(
		() => ({
			currentRunId: current()?.id,
			comparison: chosenComparison(),
			currentView: view(),
		}),
		({ currentRunId, comparison, currentView }) => {
			if (currentRunId) writeClusteringPreference("run", currentRunId);
			writeClusteringPreference("comparison", comparison);
			writeClusteringPreference("view", currentView);
		},
	);

	const input = () => ({
		runId: runId(),
		comparisonRunId: comparison()?.id,
		query: appliedQuery(),
	});
	const groups = observeInfiniteQuery<
		ClusteringGroupsResponse,
		Error,
		InfiniteData<ClusteringGroupsResponse, number>,
		QueryKey,
		number
	>(queryClient, () => {
		const request = { ...input(), sort: sort(), limit: GROUPS_PAGE_SIZE };
		const { listGroups } = getActions();
		return {
			queryKey: ["character-clustering", "groups-scroll", request],
			initialPageParam: 0,
			queryFn: ({ pageParam }) => listGroups({ ...request, offset: pageParam }),
			getNextPageParam: nextGroupOffset,
			placeholderData: { pages: [], pageParams: [] },
			staleTime: 30_000,
			enabled: Boolean(current()) && view() === "groups",
		};
	});
	const noise = observeInfiniteQuery<
		ClusteringMediaResponse,
		Error,
		InfiniteData<ClusteringMediaResponse, number>,
		QueryKey,
		number
	>(queryClient, () => {
		const request = {
			...input(),
			clusterId: -1,
			order: "name" as const,
			limit: IMAGES_PAGE_SIZE,
		};
		const { listMedia } = getActions();
		return {
			queryKey: ["character-clustering", "noise-scroll", request],
			initialPageParam: 0,
			queryFn: ({ pageParam }) => listMedia({ ...request, offset: pageParam }),
			getNextPageParam: nextMediaOffset,
			placeholderData: { pages: [], pageParams: [] },
			staleTime: 30_000,
			enabled: Boolean(current()) && view() === "noise",
		};
	});
	const detailInput = () => ({
		runId: runId(),
		comparisonRunId: comparison()?.id,
		clusterId: detailId() ?? -1,
		limit: IMAGES_PAGE_SIZE,
		query: "",
		order: detailOrder(),
	});
	const detail = observeInfiniteQuery<
		ClusteringMediaResponse,
		Error,
		InfiniteData<ClusteringMediaResponse, number>,
		QueryKey,
		number
	>(queryClient, () => {
		const request = detailInput();
		const { listMedia } = getActions();
		return {
			queryKey: ["character-clustering", "detail-scroll", request],
			initialPageParam: 0,
			queryFn: ({ pageParam }) => listMedia({ ...request, offset: pageParam }),
			getNextPageParam: nextMediaOffset,
			placeholderData: { pages: [], pageParams: [] },
			staleTime: 30_000,
			enabled: Boolean(current()) && detailId() !== null,
		};
	});

	const groupsData = () =>
		groups().isPlaceholderData ? undefined : readQueryData(groups());
	const noiseData = () =>
		noise().isPlaceholderData ? undefined : readQueryData(noise());
	const detailData = () => {
		if (detailId() === null) return;
		const { dataUpdatedAt: _dataUpdatedAt } = detail();
		return queryClient.getQueryData<InfiniteData<ClusteringMediaResponse>>([
			"character-clustering",
			"detail-scroll",
			detailInput(),
		]);
	};
	const groupItems = createMemo(
		() => groupsData()?.pages.flatMap((page) => page.groups) ?? [],
	);
	const noiseItems = createMemo(
		() => noiseData()?.pages.flatMap((page) => page.media) ?? [],
	);
	const detailItems = createMemo(
		() => detailData()?.pages.flatMap((page) => page.media) ?? [],
	);
	const reviewKey = () => JSON.stringify([input(), sort(), view()]);

	const loadGroups = () => {
		void untrack(groups).fetchNextPage({ cancelRefetch: false });
	};
	const loadNoise = () => {
		void untrack(noise).fetchNextPage({ cancelRefetch: false });
	};
	const loadDetail = () => {
		void untrack(detail).fetchNextPage({ cancelRefetch: false });
	};
	const reset = () => {
		setDetailId(null);
	};
	const follow = (cluster: number) => {
		const other = comparison();
		if (!other) return;
		const previous = runId();
		setChosenRun(other.id);
		setChosenComparison(previous);
		setDetailId(cluster < 0 ? null : cluster);
		setView(cluster < 0 ? "noise" : "groups");
		setQuery("");
		setAppliedQuery("");
	};
	const refresh = () => {
		void runs().refetch();
		if (current()) {
			if (view() === "groups") void groups().refetch();
			else void noise().refetch();
			if (detailId() !== null) void detail().refetch();
		}
	};

	const visibleError = () =>
		view() === "groups"
			? groups().isError && !groupsData()
			: noise().isError && !noiseData();
	const fetching = () =>
		view() === "groups" ? groups().isFetching : noise().isFetching;
	const fetchingMore = () =>
		view() === "groups"
			? groups().isFetchingNextPage
			: noise().isFetchingNextPage;
	const pending = () => {
		const activeQuery = view() === "groups" ? groups() : noise();
		return activeQuery.isPending || activeQuery.isPlaceholderData;
	};
	const paused = () =>
		(view() === "groups" ? groups().fetchStatus : noise().fetchStatus) ===
		"paused";
	const hasPage = () =>
		Boolean(view() === "groups" ? groupsData() : noiseData());
	const total = () =>
		view() === "groups"
			? (groupsData()?.pages[0]?.total ?? 0)
			: (noiseData()?.pages[0]?.total ?? 0);

	return {
		chosenComparison,
		setChosenRun,
		setChosenComparison,
		view,
		setView,
		query,
		setQuery,
		appliedQuery,
		setAppliedQuery,
		sort,
		setSort,
		detailId,
		setDetailId,
		detailOrder,
		setDetailOrder,
		large,
		setLarge,
		runs,
		runsData,
		current,
		comparisonOptions,
		comparison,
		groups,
		noise,
		detail,
		detailInput,
		detailData,
		groupItems,
		noiseItems,
		detailItems,
		reviewKey,
		loadGroups,
		loadNoise,
		loadDetail,
		reset,
		follow,
		refresh,
		visibleError,
		fetching,
		fetchingMore,
		pending,
		paused,
		hasPage,
		total,
	};
}
