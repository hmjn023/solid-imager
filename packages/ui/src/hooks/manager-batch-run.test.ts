import { describe, expect, it } from "vitest";
import { UI_STORAGE_KEYS } from "../shared/ui-storage";
import {
	readManagerBatchRun,
	saveManagerBatchRun,
	type ManagerBatchRun,
} from "./manager-batch-run";

function memoryStorage(): Storage {
	const values = new Map<string, string>();
	return {
		get length() {
			return values.size;
		},
		getItem: (key) => values.get(key) ?? null,
		setItem: (key, value) => {
			values.set(key, value);
		},
		removeItem: (key) => {
			values.delete(key);
		},
		clear: () => values.clear(),
		key: (index) => [...values.keys()][index] ?? null,
	};
}

describe("Manager batch recovery", () => {
	it.each(["tagging", "vectors", "thumbnails"] as const)(
		"restores job identity and options for %s",
		(tab) => {
			const storage = memoryStorage();
			const run: ManagerBatchRun = {
				jobId: "11111111-1111-4111-8111-111111111111",
				tab,
				vectorModel: "embeddinggemma2",
				force: true,
				mediaSourceId: "22222222-2222-4222-8222-222222222222",
			};
			saveManagerBatchRun(storage, run);
			expect(readManagerBatchRun(storage)).toEqual(run);
		},
	);
	it.each(["{", JSON.stringify({ jobId: "invalid", tab: "vectors" })])(
		"discards corrupt saved state",
		(value) => {
			const storage = memoryStorage();
			storage.setItem(UI_STORAGE_KEYS.managerBatchRun, value);
			expect(readManagerBatchRun(storage)).toBeNull();
			expect(storage.getItem(UI_STORAGE_KEYS.managerBatchRun)).toBeNull();
		},
	);
	it("tolerates blocked storage", () => {
		const storage = memoryStorage();
		storage.getItem = () => {
			throw new Error("blocked");
		};
		storage.setItem = () => {
			throw new Error("blocked");
		};
		expect(readManagerBatchRun(storage)).toBeNull();
		expect(() =>
			saveManagerBatchRun(storage, {
				jobId: "11111111-1111-4111-8111-111111111111",
				tab: "vectors",
				vectorModel: "ccip",
				force: false,
			}),
		).not.toThrow();
	});
});

import {
	bindUiSession,
	belongsToSession,
	scopedHistoryEntry,
	getSearchStateStorageKey,
	getSearchScrollStorageKey,
} from "../shared/ui-storage";

it("isolates search, history, media and batch jobs across local, remote and edited profiles", () => {
	const storage = memoryStorage();
	const local = { id: "local", url: null };
	const keys = () => [
		getSearchStateStorageKey("current-all"),
		getSearchScrollStorageKey("current-all", "history"),
		UI_STORAGE_KEYS.mediaContext,
		UI_STORAGE_KEYS.mediaReturn,
		UI_STORAGE_KEYS.relatedMediaSeeds,
	];
	try {
		bindUiSession(local);
		const entry = scopedHistoryEntry({ state: { semanticQuery: "private" } });
		for (const key of keys()) storage.setItem(key, "private");
		const run: ManagerBatchRun = {
			jobId: "11111111-1111-4111-8111-111111111111",
			tab: "vectors",
			vectorModel: "embeddinggemma2",
			force: true,
		};
		saveManagerBatchRun(storage, run);
		for (const url of ["https://a.test", "https://b.test"]) {
			bindUiSession({ id: "local", url });
			expect(belongsToSession(entry)).toBe(false);
			expect(belongsToSession({ state: {} })).toBe(false);
			expect(readManagerBatchRun(storage)).toBeNull();
			for (const key of keys()) {
				expect(storage.getItem(key)).toBeNull();
				storage.setItem(key, url);
			}
			saveManagerBatchRun(storage, { ...run, force: false });
		}
		bindUiSession(local);
		expect(belongsToSession(entry)).toBe(true);
		expect(readManagerBatchRun(storage)).toEqual(run);
		for (const key of keys()) expect(storage.getItem(key)).toBe("private");
	} finally {
		bindUiSession();
	}
});
