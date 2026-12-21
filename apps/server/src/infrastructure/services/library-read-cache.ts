import { setImmediate } from "node:timers/promises";
import type {
	MediaSearchRequest,
	MediaSearchResponse,
} from "@solid-imager/core/media";
import type { LibraryStatistics } from "@solid-imager/core/statistics";

function createReadCache<T>(ttlMs: number, limit: number) {
	const entries = new Map<string, { value: Promise<T>; expiresAt: number }>();
	return {
		read(key: string, load: () => Promise<T>) {
			const existing = entries.get(key);
			if (existing && existing.expiresAt > Date.now()) return existing.value;
			entries.delete(key);
			if (entries.size >= limit) {
				const oldest = entries.keys().next().value;
				if (oldest !== undefined) entries.delete(oldest);
			}
			const entry = {
				expiresAt: Number.POSITIVE_INFINITY,
				value: Promise.resolve().then(load),
			};
			entries.set(key, entry);
			void entry.value.then(
				() => {
					if (ttlMs === 0) {
						if (entries.get(key) === entry) entries.delete(key);
					} else {
						entry.expiresAt = Date.now() + ttlMs;
					}
				},
				() => {
					if (entries.get(key) === entry) entries.delete(key);
				},
			);
			return entry.value;
		},
		clear() {
			entries.clear();
		},
	};
}

export const sourceMediaCountsCache = createReadCache<Map<string, number>>(
	15_000,
	16,
);
export const libraryStatisticsCache = createReadCache<LibraryStatistics>(
	30_000,
	64,
);
export const jobBadgeCache = createReadCache<{
	active: number;
	failed: number;
}>(5_000, 1);

// Only concurrent requests share a snapshot. Never reuse a completed search.
const pendingSearches = createReadCache<MediaSearchResponse>(0, 64);

export function readMediaSearch(
	sourceId: string | null | undefined,
	params: MediaSearchRequest,
	load: () => Promise<MediaSearchResponse>,
) {
	if (params.cursor || params.offset || !params.condition) return load();
	return pendingSearches.read(JSON.stringify([sourceId, params]), async () => {
		// Let requests already waiting for I/O join before synchronous WASM work.
		await setImmediate();
		return load();
	});
}

// A read started after a write must not join an earlier snapshot.
export function invalidateLibraryReads() {
	libraryStatisticsCache.clear();
	pendingSearches.clear();
}
