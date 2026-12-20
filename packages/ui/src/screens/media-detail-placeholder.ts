import type {
	Media,
	MediaDetails,
	MediaSafe,
	MediaSearchResponse,
	RelatedMediaResponse,
} from "@solid-imager/core/media";
import type { InfiniteData, QueryClient } from "@tanstack/solid-query";
import { searchQueryKeys, sourceMediaQueryKeys } from "../query-options";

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

type PlaceholderCandidate = {
	item: Media | MediaSafe;
	dataUpdatedAt: number;
};

function pickNewerCandidate(
	current: PlaceholderCandidate | undefined,
	candidate: PlaceholderCandidate,
): PlaceholderCandidate {
	if (!current || candidate.dataUpdatedAt > current.dataUpdatedAt) {
		return candidate;
	}
	return current;
}

function findFreshestInInfiniteQueries(
	queryClient: QueryClient,
	queryKey: readonly unknown[],
	sourceId: string,
	mediaId: string,
): PlaceholderCandidate | undefined {
	let best: PlaceholderCandidate | undefined;
	const queries = queryClient.getQueryCache().findAll({ queryKey });
	for (const query of queries) {
		const dataUpdatedAt = query.state.dataUpdatedAt;
		if (best && dataUpdatedAt <= best.dataUpdatedAt) continue;
		const data = queryClient.getQueryData<InfiniteData<MediaSearchResponse>>(
			query.queryKey,
		);
		if (!data || !Array.isArray(data.pages)) continue;
		for (const page of data.pages) {
			if (!page || !Array.isArray(page.media)) continue;
			const match = page.media.find(
				(item) => item.id === mediaId && item.mediaSourceId === sourceId,
			);
			if (match) {
				best = pickNewerCandidate(best, { item: match, dataUpdatedAt });
				break;
			}
		}
	}
	return best;
}

function findFreshestInRelatedQueries(
	queryClient: QueryClient,
	sourceId: string,
	mediaId: string,
): PlaceholderCandidate | undefined {
	let best: PlaceholderCandidate | undefined;
	const queries = queryClient
		.getQueryCache()
		.findAll({ queryKey: ["relatedMedia"] });
	for (const query of queries) {
		const dataUpdatedAt = query.state.dataUpdatedAt;
		if (best && dataUpdatedAt <= best.dataUpdatedAt) continue;
		const data = queryClient.getQueryData<RelatedMediaResponse>(query.queryKey);
		if (!data) continue;
		const lists = [data.items, data.recommendations];
		for (const list of lists) {
			if (!Array.isArray(list)) continue;
			const found = list.find(
				(entry) =>
					entry.media.id === mediaId && entry.media.mediaSourceId === sourceId,
			);
			if (found) {
				best = pickNewerCandidate(best, {
					item: found.media,
					dataUpdatedAt,
				});
				break;
			}
		}
	}
	return best;
}

/** Finds a cached placeholder prioritizing the target source, then search, then related media, picking the newest `dataUpdatedAt` within each tier. */
export function findCachedMediaPlaceholder(
	queryClient: QueryClient,
	sourceId: string,
	mediaId: string,
): MediaDetails | undefined {
	const fromSource = findFreshestInInfiniteQueries(
		queryClient,
		sourceMediaQueryKeys.forSource(sourceId),
		sourceId,
		mediaId,
	);
	if (fromSource) return toPlaceholderMediaDetails(fromSource.item);

	const fromSearch = findFreshestInInfiniteQueries(
		queryClient,
		searchQueryKeys.all(),
		sourceId,
		mediaId,
	);
	if (fromSearch) return toPlaceholderMediaDetails(fromSearch.item);

	const fromRelated = findFreshestInRelatedQueries(
		queryClient,
		sourceId,
		mediaId,
	);
	if (fromRelated) return toPlaceholderMediaDetails(fromRelated.item);

	return undefined;
}

/** Memoizes placeholder lookups per `(mediaSourceId, mediaId)` so pending queries do not repeatedly scan the query cache. */
export function createPlaceholderResolver(queryClient: QueryClient) {
	let cachedKey: string | undefined;
	let cachedValue: MediaDetails | undefined;
	return (sourceId: string, mediaId: string): MediaDetails | undefined => {
		const key = `${sourceId}\0${mediaId}`;
		if (cachedKey === key) return cachedValue;
		cachedKey = key;
		cachedValue = findCachedMediaPlaceholder(queryClient, sourceId, mediaId);
		return cachedValue;
	};
}
