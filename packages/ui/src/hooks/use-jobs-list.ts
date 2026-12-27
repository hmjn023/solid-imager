import "@solid-imager/core/ark-config";
import type { AppContractClient } from "@solid-imager/core/contract";
import {
	jobListRequestSchema,
	type JobListRequest,
} from "@solid-imager/core/jobs";
import {
	useInfiniteQuery,
	useIsFetching,
	useQuery,
} from "@tanstack/solid-query";
import { useRouter, type RouterHistory } from "@tanstack/solid-router";
import { type as arkType } from "arktype";
import { saveMediaContext } from "../media/media-context";
import { createMemo, createSignal } from "solid-js";
import {
	buildInfiniteJobsQueryOptions,
	flattenJobPages,
	jobsQueryKeys,
} from "../query-options/jobs-query";
import { toQueryUiState } from "../shared/query-state";

export function jobTypesQueryOptions(
	client: Pick<AppContractClient["jobs"], "types">,
) {
	return {
		queryKey: jobsQueryKeys.types(),
		queryFn: ({ signal }: { signal: AbortSignal }) =>
			client.types(undefined, { signal }),
		staleTime: 30_000,
	};
}

const jobsHistorySchema = arkType({
	jobsView: jobListRequestSchema.pick("status", "type").merge({
		scrollTop: "number >= 0",
	}),
});

/** Shared Web/Desktop SPA list: server filters, matching totals, and independently cached pages. */
export function useJobsList(
	client: Pick<AppContractClient["jobs"], "list" | "types">,
) {
	const router = useRouter();
	const history = router.history as RouterHistory;
	const parsedState = jobsHistorySchema(history.location.state);
	const restored =
		parsedState instanceof arkType.errors ? undefined : parsedState.jobsView;
	const [status, setStatus] = createSignal<JobListRequest["status"]>(
		restored?.status,
	);
	const [type, setType] = createSignal<string | undefined>(restored?.type);
	const openMedia = async (
		mediaSourceId: string,
		mediaId: string,
		jobId: string,
		scrollTop: number,
	) => {
		// Pin the automatic first selection too, even if new jobs arrive while away.
		const jobsView = { status: status(), type: type(), scrollTop };
		await router.navigate({
			to: "/jobs",
			search: { jobId },
			replace: true,
			resetScroll: false,
			state: (state: RouterHistory["location"]["state"]) => ({
				...state,
				jobsView,
			}),
		});
		saveMediaContext(history.location.href, [{ mediaSourceId, id: mediaId }]);
		await router.navigate({
			to: "/sources/$mediaSourceId/$mediaId",
			params: { mediaSourceId, mediaId },
		});
	};
	const options = () =>
		buildInfiniteJobsQueryOptions(
			{ status: status(), type: type() },
			(input, signal) => client.list(input, { signal }),
		);
	const query = useInfiniteQuery(options);
	const types = useQuery(() => jobTypesQueryOptions(client));
	const data = createMemo(() => flattenJobPages(readQueryData(query)));
	// Read cache activity even while the observer holds committed data during
	// a transition. Probing the query's pending computation can stall rendering.
	const currentQuery = () => ({ queryKey: options().queryKey, exact: true });
	const fetching = useIsFetching(currentQuery);
	const fetchingNextPage = useIsFetching(() => ({
		...currentQuery(),
		predicate: (entry) =>
			entry.state.fetchMeta?.fetchMore?.direction === "forward",
	}));
	const isLoadingMore = () => fetchingNextPage() > 0;
	const list = {
		get data() {
			return data();
		},
		get isPending() {
			return query.isPending;
		},
	};
	const loadMore = () => {
		if (query.hasNextPage && !query.isFetching) void query.fetchNextPage();
	};
	return {
		query,
		list,
		screen: {
			initialScrollTop: restored?.scrollTop,
			onOpenMedia: openMedia,
			status,
			onStatusChange: setStatus,
			type,
			onTypeChange: setType,
			jobTypes: () => toQueryUiState(types),
			onRetryTypes: () => void types.refetch(),
			jobs: () => data()?.items ?? [],
			state: () =>
				toQueryUiState({
					data: data(),
					status: query.status,
					fetchStatus: query.fetchStatus,
					error: query.error,
				}),
			isRefreshing: () => fetching() > 0 && !isLoadingMore(),
			hasMore: () => query.hasNextPage,
			isLoadingMore,
			loadMoreError: () => query.isFetchNextPageError,
			onLoadMore: loadMore,
		},
	};
}

import { readQueryData } from "../shared/query-state";
