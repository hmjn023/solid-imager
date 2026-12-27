import "@solid-imager/core/ark-config";
import { isSafeRecord } from "@solid-imager/core/primitives";
import { type } from "arktype";
import { createSignal } from "solid-js";
import { getSessionStorage, readUiStorageValue } from "../shared/ui-storage";

// Shared browser scroll state for the web and Desktop SPA source pages.
export type SourcesState = {
	// Map of mediaSourceId to scrollY position
	scrollPositions: Record<string, number>;
};

const defaultState: SourcesState = {
	scrollPositions: {},
};

const scrollPositionsSchema = type({
	"+": "ignore",
	"[string]": "number",
}).narrow(isSafeRecord);

const sourcesStateSchema = type({
	scrollPositions: scrollPositionsSchema,
});

const STORAGE_KEY = "solid-imager-scroll-positions";
const HISTORY_MARKER = "::history:";
const MAX_HISTORY_POSITIONS = 150;

function trimHistory(positions: SourcesState["scrollPositions"]) {
	const keys = Object.keys(positions).filter((key) =>
		key.includes(HISTORY_MARKER),
	);
	const excess = keys.length - MAX_HISTORY_POSITIONS;
	for (const key of keys.slice(0, Math.max(0, excess))) {
		delete positions[key];
	}
	return excess > 0;
}

function persistToStorage(scrollPositions: SourcesState["scrollPositions"]) {
	try {
		getSessionStorage()?.setItem(
			STORAGE_KEY,
			JSON.stringify({ scrollPositions }),
		);
	} catch {
		// Keep the in-memory positions even when storage is blocked or full.
	}
}

function getInitialState(): SourcesState {
	const storage = getSessionStorage();
	const stored = storage && readUiStorageValue(storage, STORAGE_KEY);
	if (!stored) return defaultState;
	try {
		const state = sourcesStateSchema.assert(JSON.parse(stored));
		if (trimHistory(state.scrollPositions))
			persistToStorage(state.scrollPositions);
		return state;
	} catch {
		return defaultState;
	}
}

// Positions are one ordered snapshot. A store proxy coalesces delete and
// reinsert of the same key, losing the recency order used for eviction.
const [positions, setPositions] = createSignal(
	getInitialState().scrollPositions,
);
export const sourcesState = {
	get scrollPositions() {
		return positions();
	},
};

export function getScrollKey(
	mediaSourceId: string,
	historyEntryKey?: string,
): string {
	return historyEntryKey
		? `${mediaSourceId}::history:${historyEntryKey}`
		: mediaSourceId;
}

/** Reads the source scroll offset, optionally scoped to a history entry; missing offsets return zero. */
export const getScrollPosition = (
	mediaSourceId: string,
	historyEntryKey?: string,
) => {
	const position =
		sourcesState.scrollPositions[
			getScrollKey(mediaSourceId, historyEntryKey)
		] || 0;
	return position;
};

/** Updates and immediately persists a source scroll offset, optionally scoped to a history entry. */
export const setScrollPosition = (
	mediaSourceId: string,
	scrollY: number,
	historyEntryKey?: string,
) => {
	const key = getScrollKey(mediaSourceId, historyEntryKey);
	setPositions((previous) => {
		const scrollPositions = { ...previous };
		// JSON preserves insertion order for history keys. Refresh recency on write.
		delete scrollPositions[key];
		scrollPositions[key] = scrollY;
		trimHistory(scrollPositions);
		persistToStorage(scrollPositions);
		return scrollPositions;
	});
};
