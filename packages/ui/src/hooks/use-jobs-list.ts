import type { AppContractClient } from "@solid-imager/core/contract";
import type { JobListRequest } from "@solid-imager/core/jobs";
import { useInfiniteQuery, useQuery } from "@tanstack/solid-query";
import { createMemo, createSignal } from "solid-js";
import {
	buildInfiniteJobsQueryOptions,
	flattenJobPages,
	jobsQueryKeys,
} from "../query-options/jobs-query";
import { toQueryUiState } from "../query-state";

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

/** Shared Web/Tauri list: server filters, matching totals, and independently cached pages. */
export function useJobsList(
	client: Pick<AppContractClient["jobs"], "list" | "types">,
) {
	const [status, setStatus] = createSignal<JobListRequest["status"]>();
	const [type, setType] = createSignal<string>();
	const query = useInfiniteQuery(() =>
		buildInfiniteJobsQueryOptions(
			{ status: status(), type: type() },
			(input, signal) => client.list(input, { signal }),
		),
	);
	const types = useQuery(() => jobTypesQueryOptions(client));
	const data = createMemo(() => flattenJobPages(readQueryData(query)));
	// Keep the controls tied to network activity without tracking Solid's
	// pending computations while the job list and types refresh together.
	const isFetching = () => query.fetchStatus === "fetching";
	const isLoadingMore = () => isFetching() && query.isFetchingNextPage;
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
			isRefreshing: () => isFetching() && !isLoadingMore(),
			hasMore: () => query.hasNextPage,
			isLoadingMore,
			loadMoreError: () => query.isFetchNextPageError,
			onLoadMore: loadMore,
		},
	};
}

import { readQueryData } from "../query-state";
