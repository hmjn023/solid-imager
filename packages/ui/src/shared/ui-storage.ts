// Electrobun binds a document to one connection before rendering the Web UI.
// Web and SSR keep their existing unscoped keys.
let connectionScope: string | undefined;
export function bindUiSession(connection?: { id: string; url: string | null }) {
	connectionScope =
		connection && JSON.stringify([connection.id, connection.url]);
}
export function sessionKey(key: string) {
	return connectionScope
		? `solid-imager:connection:${connectionScope}:${key}`
		: key;
}
export function scopedHistoryEntry<T extends object>(entry: T) {
	return connectionScope ? { ...entry, connectionScope } : entry;
}
export function belongsToSession(entry: Record<string, unknown>) {
	return entry.connectionScope === connectionScope;
}

export const UI_STORAGE_KEYS = {
	danbooruSearch: "solid-imager:danbooru:search",
	sidebarExpanded: "solid-imager:sidebar-expanded",
	searchViewMode: "solid-imager:search:view-mode",
	ipViewMode: "solid-imager:ips:view-mode",
	projectViewMode: "solid-imager:projects:view-mode",
	tagViewMode: "solid-imager:tags:view-mode",
	characterViewMode: "solid-imager:characters:view-mode",
	generationPresetViewMode: "solid-imager:generation-presets:view-mode",
	sourceViewMode: "solid-imager:source-media:view-mode",
	gridDensity: "solid-imager:collection:grid-density",
	get mediaContext() {
		return sessionKey("solid-imager:media-context");
	},
	get mediaReturn() {
		return sessionKey("solid-imager:media-return");
	},
	get relatedMediaSeeds() {
		return sessionKey("solid-imager:related-media-seeds:v1");
	},
	get managerBatchRun() {
		return sessionKey("solid-imager:manager:batch-run");
	},
	theme: "solid-imager:theme",
} as const;

const SEARCH_STATE_STORAGE_PREFIX = "solid-imager:search-state:";
const SEARCH_SCROLL_STORAGE_PREFIX = "solid-imager:search-scroll:";

export function getSessionStorage(): Storage | null {
	try {
		return typeof sessionStorage === "undefined" ? null : sessionStorage;
	} catch {
		return null;
	}
}

/** Read a UI preference or media-navigation value. */
export function readUiStorageValue(
	storage: Storage,
	key: string,
): string | null {
	try {
		return storage.getItem(key);
	} catch {
		return null;
	}
}

/** Remove a UI storage value. */
export function removeUiStorageValue(storage: Storage, key: string): void {
	try {
		storage.removeItem(key);
	} catch {
		// UI storage is optional; a blocked remove must not break navigation.
	}
}

export function getSearchStateStorageKey(presetName: string): string {
	return sessionKey(`${SEARCH_STATE_STORAGE_PREFIX}${presetName}`);
}

export function getSearchScrollStorageKey(
	presetName: string,
	historyEntryKey?: string,
): string {
	return sessionKey(
		historyEntryKey
			? `${SEARCH_SCROLL_STORAGE_PREFIX}history:${historyEntryKey}`
			: `${SEARCH_SCROLL_STORAGE_PREFIX}${presetName}`,
	);
}

export function readSearchStateStorageValue(
	storage: Storage,
	presetName: string,
): string | null {
	return readUiStorageValue(storage, getSearchStateStorageKey(presetName));
}

export function readSearchScrollStorageValue(
	storage: Storage,
	presetName: string,
	historyEntryKey?: string,
): string | null {
	return readUiStorageValue(
		storage,
		getSearchScrollStorageKey(presetName, historyEntryKey),
	);
}
