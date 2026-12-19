import {
	defaultState,
	getSearchConditionFromState,
} from "@solid-imager/core/search";
import {
	buildSearchResultsQueryOptions,
	buildSourceMediaResultsQueryOptions,
	type InitialSearchState,
	readPersistedSearchSession,
	SEARCH_COLLECTION_PAGE_SIZE,
} from "@solid-imager/ui/search";
import { searchQueryKeys, sourceMediaQueryKeys } from "@solid-imager/ui/query";
import type { QueryClient } from "@tanstack/solid-query";
import { isServer } from "@solidjs/web";
import { orpc } from "./orpc-client";
import { searchMedia, searchSemantic, searchSimilar } from "./search-api";

/** Resolves shareable search inputs before the document render and primes the route's query. */
export async function loadInitialSearch(
	queryClient: QueryClient,
	snapshotId?: string,
	sourceId?: string,
	preload = false,
): Promise<InitialSearchState | undefined> {
	if (!isServer && !preload) return;

	const snapshot = snapshotId
		? await orpc.searchSnapshots.get({ id: snapshotId }).catch(() => undefined)
		: undefined;
	const state =
		isServer || snapshot
			? { ...defaultState, ...snapshot?.state }
			: readPersistedSearchSession(sourceId ?? "current-all");
	if (!state || (snapshotId && !snapshot && !isServer)) return;
	const condition = getSearchConditionFromState(state);
	const input = {
		condition,
		conditionKey: JSON.stringify(condition ?? null),
		sort: state.sortBy,
		order: state.sortOrder,
		limit: SEARCH_COLLECTION_PAGE_SIZE,
		similarityAnchorMediaId: state.similarityAnchorMediaId,
		similarityAnchorRegionId: state.similarityAnchorRegionId,
		similarityModel: state.similarityModel,
		similarityScope: state.similarityScope,
		similarityTopK: state.similarityTopK,
		semanticQuery: state.semanticQuery,
		searchMedia,
		searchSemantic,
		searchSimilar,
	};
	const prime = (queryKey: readonly unknown[], load: Promise<unknown>) => {
		if (isServer) return load;
		// Show the warmed result immediately and revalidate on mount, even when
		// the previous route had no active source stream.
		return load.then(() =>
			queryClient.invalidateQueries({
				queryKey,
				exact: true,
				type: "inactive",
				refetchType: "none",
			}),
		);
	};
	let load: Promise<unknown>;
	if (sourceId) {
		const options = buildSourceMediaResultsQueryOptions({ ...input, sourceId });
		load = prime(options.queryKey, queryClient.infiniteQuery(options));
	} else {
		const options = buildSearchResultsQueryOptions({
			...input,
			mode: state.mode,
			sourceId: state.selectedSource || undefined,
			limit: Math.max(state.limit, SEARCH_COLLECTION_PAGE_SIZE),
		});
		load = prime(options.queryKey, queryClient.infiniteQuery(options));
	}
	if (!isServer) {
		void load.catch(() => undefined);
		return;
	}
	await load.catch(() => {
		// Keep the regular browser query and its retry UI available after a server error.
		queryClient.removeQueries({
			queryKey: sourceId
				? sourceMediaQueryKeys.forSource(sourceId)
				: searchQueryKeys.all(),
		});
	});
	return { state, snapshot };
}
