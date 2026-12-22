import { createPresentedResults } from "../media/media-transition";
import type { MediaSearchResponse } from "@solid-imager/core/media";
import type {
	FetchNextPageOptions,
	InfiniteData,
	QueryClient,
	QueryKey,
	RefetchOptions,
} from "@tanstack/solid-query";
import { isServer } from "@solidjs/web";
import {
	createEffect,
	createMemo,
	createSignal,
	onCleanup,
	onSettled,
	untrack,
} from "solid-js";
import { type QueryStateLike, toQueryUiState } from "../shared/query-state";
import { createSynchronousState } from "../utils/synchronous-state";
import { createStableMediaResults } from "./stable-media-results";

type MediaQueryOptions = {
	queryKey: QueryKey;
	meta?: Record<string, unknown>;
};

type MediaQuery = Pick<
	QueryStateLike<never>,
	"error" | "status" | "fetchStatus"
> & {
	dataUpdatedAt: number;
	hasNextPage: boolean;
	isFetchNextPageError: boolean;
	isFetching: boolean;
	refetch: (options: RefetchOptions) => Promise<unknown>;
	fetchNextPage: (options: FetchNextPageOptions) => Promise<unknown>;
};

function hasMatchedRegionScore(
	value: unknown,
): value is { mediaId: string; matchedRegionId: string } {
	return (
		typeof value === "object" &&
		value !== null &&
		"mediaId" in value &&
		typeof value.mediaId === "string" &&
		"matchedRegionId" in value &&
		typeof value.matchedRegionId === "string" &&
		value.matchedRegionId.length > 0
	);
}

/** Derives a lookup from media ID to matched region ID across similarity result pages. */
export function createMatchedRegionLookup(
	data: () => InfiniteData<MediaSearchResponse> | undefined,
): (mediaId: string) => string | undefined {
	const matchedRegionByMediaId = createMemo(() => {
		const map = new Map<string, string>();
		const pages = data()?.pages ?? [];
		for (const page of pages) {
			if (!("scores" in page) || !Array.isArray(page.scores)) continue;
			for (const score of page.scores) {
				if (hasMatchedRegionScore(score)) {
					map.set(score.mediaId, score.matchedRegionId);
				}
			}
		}
		return map;
	});
	return (mediaId: string) => matchedRegionByMediaId().get(mediaId);
}

export function createInfiniteMediaResults(
	client: QueryClient,
	options: () => MediaQueryOptions,
	query: () => MediaQuery,
	settings: { hasInitialData: () => boolean; isRestored: () => boolean },
) {
	const cached = (key: QueryKey) =>
		client.getQueryData<InfiniteData<MediaSearchResponse>>(key);
	const initial = untrack(() => {
		if (!settings.hasInitialData()) return;
		const key = options().queryKey;
		const data = cached(key);
		if (data) return { data, key: JSON.stringify(key) };
	});
	// The Query 6 data accessor participates in Solid transitions. Read committed
	// cache entries here so the grid can stay mounted through a query-key change.
	const resolved = createMemo((previous: typeof initial) => {
		if (isServer) return initial;
		const { queryKey, meta } = options();
		const status = query().status;
		const { dataUpdatedAt: _dataUpdatedAt } = query();
		const data = cached(queryKey);
		if (data) {
			const key = JSON.stringify(queryKey);
			return previous?.data === data && previous.key === key
				? previous
				: { data, key };
		}
		if (meta?.preservePreviousResults === true && status !== "error")
			return previous;
	});

	const rendered = createPresentedResults(resolved);
	const data = () => rendered()?.data;
	const results = createStableMediaResults(data);
	// Track the actual pagination command without reading the query's async
	// data projection on the first paint, when it has not settled yet.
	const nextPage = createSynchronousState(false);
	let refreshAfterPage: string | undefined;
	onCleanup(() => {
		refreshAfterPage = undefined;
	});
	const refresh = () => {
		if (nextPage.current()) {
			refreshAfterPage = JSON.stringify(options().queryKey);
			return;
		}
		void untrack(query).refetch({ cancelRefetch: false });
	};
	const fetchNextPage = async () => {
		if (
			!settings.isRestored() ||
			nextPage.current() ||
			!untrack(query).hasNextPage
		)
			return;
		nextPage.set(true);
		try {
			return await untrack(query).fetchNextPage({ cancelRefetch: false });
		} finally {
			nextPage.set(false);
			const refreshKey = refreshAfterPage;
			refreshAfterPage = undefined;
			if (refreshKey && refreshKey === JSON.stringify(options().queryKey))
				refresh();
		}
	};
	const [mounted, setMounted] = createSignal(false);
	onSettled(() => {
		setMounted(true);
	});
	let attempted = "";
	createEffect(
		() => {
			if (!mounted()) return;
			const entry = rendered();
			const key = JSON.stringify(options().queryKey);
			return settings.isRestored() &&
				entry?.key === key &&
				entry.data.pages.length === 1 &&
				entry.data.pages[0]?.nextCursor &&
				!query().isFetchNextPageError &&
				query().fetchStatus === "idle"
				? key
				: undefined;
		},
		(key) => {
			if (!key || key === attempted || document.visibilityState !== "visible")
				return;
			if (
				"connection" in navigator &&
				(navigator.connection as { saveData?: boolean })?.saveData
			)
				return;
			const load = () => {
				attempted = key;
				void fetchNextPage();
			};
			if (typeof requestIdleCallback === "function") {
				const idle = requestIdleCallback(load, { timeout: 1200 });
				return () => cancelIdleCallback(idle);
			}
			const timer = setTimeout(load, 150);
			return () => clearTimeout(timer);
		},
	);

	return {
		data,
		fetchNextPage,
		isFetchingNextPage: nextPage.read,
		refresh,
		results,
		current: () => rendered()?.key === JSON.stringify(options().queryKey),
		contentState: () => {
			const items = data() ? results() : undefined;
			const fetchStatus = query().fetchStatus;
			return toQueryUiState(
				{
					data: items,
					error: query().error,
					status: query().status,
					fetchStatus:
						fetchStatus === "idle" && items && query().isFetching
							? "fetching"
							: fetchStatus,
				},
				{ isEmpty: (items) => items.length === 0 },
			);
		},
	};
}
