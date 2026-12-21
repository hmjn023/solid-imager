import {
	createHotkeyHintMode,
	createSuspendCharacterKeys,
	detectPlatform,
} from "@tanstack/solid-hotkeys";
import {
	type Accessor,
	createContext,
	createSignal,
	onCleanup,
	onSettled,
	type ParentComponent,
	useContext,
} from "solid-js";

import {
	DEFAULT_SHORTCUT_BINDINGS,
	getShortcutDefinition,
	type ShortcutBinding,
	type ShortcutBindings,
	type ShortcutId,
} from "./definitions";
import {
	findShortcutConflict,
	hasCustomShortcutBindings,
	parseShortcutBinding,
	parseStoredShortcutPreferences,
	SHORTCUT_PREFERENCES_STORAGE_KEY,
	type ShortcutBindingParseResult,
	type ShortcutConflict,
	type ShortcutPlatform,
	serializeShortcutPreferences,
} from "./preferences-storage";

export type ShortcutBindingUpdateResult =
	| {
			readonly status: "updated";
			readonly binding: ShortcutBinding;
	  }
	| {
			readonly status: "conflict";
			readonly conflict: ShortcutConflict;
	  }
	| {
			readonly status: "invalid";
			readonly messages: readonly string[];
	  }
	| {
			readonly status: "unavailable";
	  };

export const CHARACTER_KEYS_KEY = "solid-imager.suspend-character-keys";
export const HINT_MODE_KEY = "solid-imager.shortcut-hints";
type HintMode = "matching" | "all" | "off";

function parseHintMode(value: string | null): HintMode {
	return value === "all" || value === "off" ? value : "matching";
}

export interface ShortcutPreferences {
	readonly characterKeysSuspended: Accessor<boolean>;
	readonly setCharacterKeysSuspended: (value: boolean) => void;
	readonly hintMode: Accessor<HintMode>;
	readonly setHintMode: (value: string) => void;
	readonly bindings: Accessor<ShortcutBindings>;
	readonly getBinding: (id: ShortcutId) => ShortcutBinding;
	readonly updateBinding: (
		id: ShortcutId,
		binding: ShortcutBinding,
	) => ShortcutBindingUpdateResult;
	readonly resetBinding: (id: ShortcutId) => ShortcutBindingUpdateResult;
	readonly resetAllBindings: () => void;
	readonly findConflict: (
		id: ShortcutId,
		binding: ShortcutBinding,
		event?: KeyboardEvent,
	) => ShortcutConflict | null;
	readonly hasCustomBindings: Accessor<boolean>;
	readonly recordingShortcutId: Accessor<ShortcutId | null>;
	readonly isRecording: Accessor<boolean>;
	readonly setRecordingShortcutId: (id: ShortcutId | null) => void;
	readonly isSuspended: Accessor<boolean>;
	readonly setSuspended: (suspended: boolean) => void;
}

const ShortcutPreferencesContext = createContext<ShortcutPreferences | null>(
	null,
);

function unavailableUpdate(): ShortcutBindingUpdateResult {
	return { status: "unavailable" };
}

const DEFAULT_SHORTCUT_PREFERENCES: ShortcutPreferences = {
	characterKeysSuspended: () => false,
	setCharacterKeysSuspended: () => undefined,
	hintMode: () => "matching",
	setHintMode: () => undefined,
	bindings: () => DEFAULT_SHORTCUT_BINDINGS,
	getBinding: (id) => DEFAULT_SHORTCUT_BINDINGS[id],
	updateBinding: unavailableUpdate,
	resetBinding: unavailableUpdate,
	resetAllBindings: () => undefined,
	findConflict: (id, binding, event) =>
		findShortcutConflict(
			DEFAULT_SHORTCUT_BINDINGS,
			id,
			binding,
			"linux",
			event,
		),
	hasCustomBindings: () => false,
	recordingShortcutId: () => null,
	isRecording: () => false,
	setRecordingShortcutId: () => undefined,
	isSuspended: () => false,
	setSuspended: () => undefined,
};

function getBrowserLocalStorage(): Storage | null {
	if (typeof window === "undefined") {
		return null;
	}

	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

export function hasOpenDialog(): boolean {
	return (
		typeof document !== "undefined" &&
		document.querySelector(
			':is([role="dialog"], [role="alertdialog"]):not([hidden], [data-closed])',
		) !== null
	);
}

/** Provides editable shortcut bindings, restoring browser preferences on mount and retaining in-memory changes if storage fails. */
export const ShortcutPreferencesProvider: ParentComponent = (props) => {
	const [characterKeysSuspended, setCharacterKeysSuspended] =
		createSuspendCharacterKeys();
	const [hintMode, setHintMode] = createHotkeyHintMode();
	const [bindings, setBindings] = createSignal<ShortcutBindings>(
		DEFAULT_SHORTCUT_BINDINGS,
	);
	const [recordingShortcutId, setRecordingShortcutId] =
		createSignal<ShortcutId | null>(null);
	const [manualSuspended, setManualSuspended] = createSignal(false);
	const [modalSuspended, setModalSuspended] = createSignal(false);
	let storage: Storage | null = null;
	let platform: ShortcutPlatform = "linux";
	let modalObserver: MutationObserver | undefined;

	const persist = (nextBindings: ShortcutBindings): void => {
		if (storage === null) {
			return;
		}

		try {
			storage.setItem(
				SHORTCUT_PREFERENCES_STORAGE_KEY,
				serializeShortcutPreferences(nextBindings, platform),
			);
		} catch {
			// Preferences remain available for the current session if storage is full
			// or unavailable in a privacy-restricted browser context.
		}
	};

	const commitBindings = (nextBindings: ShortcutBindings): void => {
		setBindings(nextBindings);
		persist(nextBindings);
	};

	const updateBinding = (
		id: ShortcutId,
		candidate: ShortcutBinding,
	): ShortcutBindingUpdateResult => {
		const parsed: ShortcutBindingParseResult = parseShortcutBinding(
			candidate,
			platform,
		);
		if (!parsed.valid) {
			return { status: "invalid", messages: parsed.messages };
		}

		const conflict = findShortcutConflict(
			bindings(),
			id,
			parsed.binding,
			platform,
		);
		if (conflict !== null) {
			return { status: "conflict", conflict };
		}

		const nextBindings: ShortcutBindings = {
			...bindings(),
			[id]: parsed.binding,
		};
		commitBindings(nextBindings);
		return { status: "updated", binding: parsed.binding };
	};

	const resetBinding = (id: ShortcutId): ShortcutBindingUpdateResult =>
		updateBinding(id, getShortcutDefinition(id).defaultBinding);

	const resetAllBindings = (): void => {
		commitBindings(DEFAULT_SHORTCUT_BINDINGS);
	};

	const contextValue: ShortcutPreferences = {
		characterKeysSuspended,
		setCharacterKeysSuspended: (value) => {
			setCharacterKeysSuspended(value);
			try {
				storage?.setItem(CHARACTER_KEYS_KEY, String(value));
			} catch {
				/* Keep the setting in memory. */
			}
		},
		hintMode: () => parseHintMode(hintMode()),
		setHintMode: (value) => {
			const mode = parseHintMode(value);
			setHintMode(mode);
			try {
				storage?.setItem(HINT_MODE_KEY, mode);
			} catch {
				/* Keep the setting in memory. */
			}
		},
		bindings,
		getBinding: (id) => bindings()[id],
		updateBinding,
		resetBinding,
		resetAllBindings,
		findConflict: (id, binding, event) =>
			findShortcutConflict(bindings(), id, binding, platform, event),
		hasCustomBindings: () => hasCustomShortcutBindings(bindings(), platform),
		recordingShortcutId,
		isRecording: () => recordingShortcutId() !== null,
		setRecordingShortcutId,
		isSuspended: () => manualSuspended() || modalSuspended(),
		setSuspended: setManualSuspended,
	};

	onCleanup(() => {
		modalObserver?.disconnect();
	});

	onSettled(() => {
		const syncModalSuspended = () => {
			setModalSuspended(hasOpenDialog());
		};
		syncModalSuspended();
		if (typeof MutationObserver !== "undefined" && document.body) {
			modalObserver = new MutationObserver(syncModalSuspended);
			modalObserver.observe(document.body, {
				attributes: true,
				attributeFilter: ["role", "hidden", "data-closed"],
				childList: true,
				subtree: true,
			});
		}

		platform = detectPlatform();
		storage = getBrowserLocalStorage();
		if (storage === null) {
			return;
		}

		try {
			setCharacterKeysSuspended(storage.getItem(CHARACTER_KEYS_KEY) === "true");
			setHintMode(parseHintMode(storage.getItem(HINT_MODE_KEY)));
			setBindings(
				parseStoredShortcutPreferences(
					storage.getItem(SHORTCUT_PREFERENCES_STORAGE_KEY),
					platform,
				),
			);
		} catch {
			setBindings(DEFAULT_SHORTCUT_BINDINGS);
		}
	});

	return (
		<ShortcutPreferencesContext value={contextValue}>
			{props.children}
		</ShortcutPreferencesContext>
	);
};

export function useOptionalShortcutPreferences():
	| ShortcutPreferences
	| undefined {
	return useContext(ShortcutPreferencesContext) ?? undefined;
}

/** Returns the preferences context or a read-only default implementation when no provider is present. */
export function useShortcutPreferences(): ShortcutPreferences {
	return useOptionalShortcutPreferences() ?? DEFAULT_SHORTCUT_PREFERENCES;
}
