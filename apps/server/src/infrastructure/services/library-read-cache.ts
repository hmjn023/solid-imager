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
					entry.expiresAt = Date.now() + ttlMs;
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
