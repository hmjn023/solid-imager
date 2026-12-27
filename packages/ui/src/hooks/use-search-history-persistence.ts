import { debounce } from "@solid-primitives/scheduled";
import {
	defaultState,
	type SafeSearchSnapshot,
	type SearchSnapshotState,
	searchSnapshotStateSchema,
} from "@solid-imager/core/search";
import { hashKey } from "@tanstack/solid-query";
import type { HistoryLocation, RouterHistory } from "@tanstack/solid-router";
import { useLocation, useRouter } from "@tanstack/solid-router";
import { type } from "arktype";
import {
	createEffect,
	createMemo,
	createSignal,
	onCleanup,
	reconcile,
	untrack,
} from "solid-js";
import { isServer } from "@solidjs/web";
import type { SearchHistoryClient } from "../search/search-history-client";
import { useInitialSearch } from "../search/search-initial-state";
import { searchState, setSearchState } from "../stores/search-store";
import {
	readPersistedSearchScrollPosition,
	type SearchPersistenceOptions,
	type SearchPersistenceSource,
	useCurrentSearchPersistence,
} from "./use-current-search-persistence";

import { belongsToSession, scopedHistoryEntry } from "../shared/ui-storage";

const HISTORY_VERSION = 1 as const;
const HISTORY_COMMIT_DEBOUNCE_MS = 500;

type HistorySnapshotEntry = {
	version: typeof HISTORY_VERSION;
	id?: string;
	state: SearchSnapshotState;
};

type NavigationBlockerArgs = {
	currentLocation: Pick<HistoryLocation, "pathname">;
	nextLocation: Pick<HistoryLocation, "pathname" | "href" | "state">;
	action: "PUSH" | "REPLACE" | "FORWARD" | "BACK" | "GO";
};

type SearchHistoryOptions = SearchPersistenceOptions & {
	client: SearchHistoryClient;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function getRecord(value: unknown): Record<string, unknown> {
	return isRecord(value) ? value : {};
}

function parseHistoryEntry(value: unknown): HistorySnapshotEntry | null {
	const record = getRecord(value);
	const candidate = record.searchSnapshot;
	if (
		!isRecord(candidate) ||
		!belongsToSession(candidate) ||
		candidate.version !== HISTORY_VERSION
	) {
		return null;
	}
	const parsed = searchSnapshotStateSchema(candidate.state);
	if (parsed instanceof type.errors) {
		return null;
	}
	return {
		version: HISTORY_VERSION,
		...(typeof candidate.id === "string" ? { id: candidate.id } : {}),
		state: parsed,
	};
}

function readSnapshotState(): SearchSnapshotState | null {
	const parsed = searchSnapshotStateSchema({
		mode: searchState.mode,
		searchQuery: searchState.searchQuery,
		selectedTags: [...searchState.selectedTags],
		excludeTags: [...searchState.excludeTags],
		tagMode: searchState.tagMode,
		selectedSource: searchState.selectedSource,
		selectedProjects: [...searchState.selectedProjects],
		selectedIps: [...searchState.selectedIps],
		selectedCharacters: [...searchState.selectedCharacters],
		selectedAuthors: [...searchState.selectedAuthors],
		advancedCondition: searchState.advancedCondition,
		similarityAnchorMediaId: searchState.similarityAnchorMediaId,
		similarityAnchorRegionId: searchState.similarityAnchorRegionId,
		similarityTopK: searchState.similarityTopK,
		similarityModel: searchState.similarityModel,
		similarityScope: searchState.similarityScope,
		semanticQuery: searchState.semanticQuery,
		limit: searchState.limit,
		sortBy: searchState.sortBy,
		sortOrder: searchState.sortOrder,
	});
	return parsed instanceof type.errors ? null : parsed;
}

function stateKey(state: SearchSnapshotState): string {
	// PostgreSQL jsonb may reorder keys, including inside advanced conditions.
	return hashKey([state]);
}

function applySnapshotState(state: SearchSnapshotState, scrollY = 0): void {
	setSearchState(reconcile({ ...defaultState, ...state, offset: 0, scrollY }));
}

function createPathWithoutSnapshot(href: string): string {
	const url = new URL(href, "http://solid-imager.invalid");
	url.searchParams.delete("search");
	return `${url.pathname}${url.search}${url.hash}`;
}

function createPathWithSnapshot(href: string, id: string): string {
	const url = new URL(href, "http://solid-imager.invalid");
	url.searchParams.set("search", id);
	return `${url.pathname}${url.search}${url.hash}`;
}

function readSnapshotId(href: string): string | undefined {
	const id = new URL(href, "http://solid-imager.invalid").searchParams.get(
		"search",
	);
	return id || undefined;
}

function readHistoryEntryKey(state: unknown, href: string): string {
	const record = getRecord(state);
	const key = record.__TSR_key ?? record.key;
	return typeof key === "string" && key.length > 0 ? key : href;
}

function removeSearchSnapshot(state: unknown): Record<string, unknown> {
	const nextState = { ...getRecord(state) };
	delete nextState.searchSnapshot;
	delete nextState.searchScrollKey;
	return nextState;
}

/**
 * Restores a search state from the URL/history entry and captures settled
 * result-changing state as browser history entries.
 */
export function useSearchHistoryPersistence(
	sourceId: SearchPersistenceSource,
	options: SearchHistoryOptions,
) {
	const sessionRestored = useCurrentSearchPersistence(sourceId, options);
	const initialSearch = useInitialSearch();
	const router = useRouter();
	// The UI package has no registered route tree, so type the library history API here.
	const history = router.history as RouterHistory;
	const location = useLocation();
	const [historyRestored, setHistoryRestored] = createSignal(false);
	let lastEntryKey: string | null = null;
	let lastSessionReady: boolean | null = null;
	let skipNextCommitState: string | null = null;
	let restoreGeneration = 0;

	const isRestored = createMemo(() => sessionRestored() && historyRestored());
	const finishRestore = () => {
		setHistoryRestored(true);
		initialSearch?.finish();
	};

	const currentHref = () => history.location.href;
	const currentHistoryState = () => history.location.state;
	const routePathname = new URL(currentHref(), "http://solid-imager.invalid")
		.pathname;
	const currentEntryKey = () =>
		readHistoryEntryKey(currentHistoryState(), currentHref());

	// Snapshot-only replacements regenerate __TSR_key. Preserve the original
	// scroll owner, while still checking the router key for stale captures.
	const scrollEntryKey = () => {
		location();
		const key = getRecord(currentHistoryState()).searchScrollKey;
		return typeof key === "string" && key ? key : currentEntryKey();
	};
	const replaceSnapshot = (path: string, entry?: HistorySnapshotEntry) => {
		history.replace(
			path,
			{
				...getRecord(currentHistoryState()),
				...(entry ? { searchSnapshot: scopedHistoryEntry(entry) } : {}),
				searchScrollKey: untrack(scrollEntryKey),
			},
			{ ignoreBlocker: true },
		);
		history.flush();
	};

	const captureForCurrentEntry = async (
		entryKey: string,
		state: SearchSnapshotState,
	) => {
		try {
			const response = await options.client.capture(state);
			if (
				new URL(currentHref(), "http://solid-imager.invalid").pathname !==
					routePathname ||
				currentEntryKey() !== entryKey
			) {
				return;
			}
			const currentEntry = parseHistoryEntry(currentHistoryState());
			const nextEntry: HistorySnapshotEntry = {
				version: HISTORY_VERSION,
				id: response.id,
				state: currentEntry?.state ?? state,
			};
			const path = createPathWithSnapshot(currentHref(), response.id);
			replaceSnapshot(path, nextEntry);
		} catch {
			// The local history entry remains usable when the server is unavailable.
		}
	};

	createEffect(
		() => {
			if (isServer) return;
			location();
			return {
				sessionReady: sessionRestored(),
				href: currentHref(),
				entryKey: scrollEntryKey(),
				initialSnapshot: initialSearch?.initial()?.snapshot,
				source: typeof sourceId === "function" ? sourceId() : sourceId,
			};
		},
		(current) => {
			if (!current) return;
			const { sessionReady, href, entryKey, initialSnapshot, source } = current;
			if (entryKey === lastEntryKey && sessionReady === lastSessionReady)
				return;
			lastEntryKey = entryKey;
			lastSessionReady = sessionReady;
			const generation = ++restoreGeneration;
			setHistoryRestored(false);
			const prior = getRecord(currentHistoryState()).searchSnapshot;
			const foreign = isRecord(prior) && !belongsToSession(prior);
			const queryId = foreign ? undefined : readSnapshotId(href);
			const localEntry = parseHistoryEntry(currentHistoryState());

			const restore = async () => {
				let snapshotState: SearchSnapshotState | null = null;
				if (queryId && localEntry?.id === queryId) {
					snapshotState = localEntry.state;
				} else if (queryId) {
					try {
						const snapshot: SafeSearchSnapshot =
							initialSnapshot?.id === queryId
								? initialSnapshot
								: await options.client.get(queryId);
						if (generation !== restoreGeneration) return;
						snapshotState = snapshot.state;
						// Keep a server-restored snapshot in the local history entry too.
						// Otherwise leaving this view captures an identical new entry with
						// no URL id, whose async capture may finish after navigation.
						replaceSnapshot(href, {
							version: HISTORY_VERSION,
							id: queryId,
							state: snapshotState,
						});
					} catch {
						if (generation !== restoreGeneration) return;
						// A deleted/invalid shared snapshot falls back to the current session.
						replaceSnapshot(createPathWithoutSnapshot(href));
					}
				} else if (localEntry) {
					snapshotState = localEntry.state;
				}

				if (generation !== restoreGeneration) return;
				if (snapshotState) {
					applySnapshotState(
						snapshotState,
						readPersistedSearchScrollPosition(source ?? undefined, {
							historyEntryKey: entryKey,
						}),
					);
					skipNextCommitState = stateKey(snapshotState);
					finishRestore();
					return;
				}
				if (!sessionReady) {
					setHistoryRestored(false);
					return;
				}

				const state = untrack(readSnapshotState);
				if (!state) {
					finishRestore();
					return;
				}
				skipNextCommitState = stateKey(state);
				const entry: HistorySnapshotEntry = {
					version: HISTORY_VERSION,
					state,
				};
				replaceSnapshot(createPathWithoutSnapshot(currentHref()), entry);
				const localEntryKey = currentEntryKey();
				finishRestore();
				void captureForCurrentEntry(localEntryKey, state);
			};

			void restore();
		},
	);

	const commitCurrentState = () => {
		if (
			!isRestored() ||
			new URL(currentHref(), "http://solid-imager.invalid").pathname !==
				routePathname
		) {
			return;
		}
		const state = untrack(readSnapshotState);
		if (!state) return;
		const key = stateKey(state);
		if (skipNextCommitState === key) {
			skipNextCommitState = null;
			return;
		}
		const currentEntry = parseHistoryEntry(currentHistoryState());
		if (currentEntry && stateKey(currentEntry.state) === key) return;
		skipNextCommitState = key;
		const entry: HistorySnapshotEntry = { version: HISTORY_VERSION, state };
		history.push(
			createPathWithoutSnapshot(currentHref()),
			{
				...removeSearchSnapshot(currentHistoryState()),
				searchSnapshot: scopedHistoryEntry(entry),
			},
			{ ignoreBlocker: true },
		);
		history.flush();
		const pushedKey = currentEntryKey();
		void captureForCurrentEntry(pushedKey, state);
	};

	let navigationCommitTriggered = false;
	const disposeNavigationBlocker = isServer
		? undefined
		: history.block({
				enableBeforeUnload: false,
				blockerFn: ({
					currentLocation,
					nextLocation,
					action,
				}: NavigationBlockerArgs) => {
					if (
						(action !== "PUSH" && action !== "REPLACE") ||
						currentLocation.pathname !== routePathname ||
						nextLocation.pathname === routePathname
					) {
						return false;
					}
					navigationCommitTriggered = true;
					commitCurrentState();
					if (action === "REPLACE") {
						history.replace(
							nextLocation.href,
							removeSearchSnapshot(nextLocation.state),
							{
								ignoreBlocker: true,
							},
						);
					} else {
						history.push(
							nextLocation.href,
							removeSearchSnapshot(nextLocation.state),
							{ ignoreBlocker: true },
						);
					}
					history.flush();
					return true;
				},
			});

	const scheduleCommit = debounce(
		commitCurrentState,
		HISTORY_COMMIT_DEBOUNCE_MS,
	);
	createEffect(
		() => {
			if (isServer || !isRestored()) return;
			const state = readSnapshotState();
			return state && stateKey(state);
		},
		(key) => {
			if (!key) return;
			if (skipNextCommitState === key) {
				skipNextCommitState = null;
				return;
			}
			scheduleCommit();
		},
	);

	onCleanup(() => {
		disposeNavigationBlocker?.();
		if (!navigationCommitTriggered) commitCurrentState();
	});

	return {
		isRestored,
		commitNow: commitCurrentState,
		historyEntryKey: scrollEntryKey,
	};
}
