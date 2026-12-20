import { createSignal } from "solid-js";
import { readUiStorageValue, UI_STORAGE_KEYS } from "./ui-storage";

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_PREFERENCES: readonly ThemePreference[] = [
	"system",
	"light",
	"dark",
];

export const THEME_STORAGE_KEY = UI_STORAGE_KEYS.theme;

const COLOR_SCHEME_QUERY = "(prefers-color-scheme: dark)";

/**
 * Self-contained inline script that applies the saved or system theme before
 * first paint to avoid a flash of unstyled/wrong-theme content (FOUC).
 */
export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});var d=p==="dark"||(p!=="light"&&window.matchMedia(${JSON.stringify(COLOR_SCHEME_QUERY)}).matches);var r=document.documentElement;r.classList.toggle("dark",d);r.dataset.theme=d?"dark":"light";r.style.colorScheme=d?"dark":"light";}catch{}})();`;

const [themePreferenceSignal, setThemePreferenceSignal] =
	createSignal<ThemePreference>("system");
const [resolvedThemeSignal, setResolvedThemeSignal] =
	createSignal<ResolvedTheme>("light");

export function themePreference(): ThemePreference {
	return themePreferenceSignal();
}

export function resolvedTheme(): ResolvedTheme {
	return resolvedThemeSignal();
}

export function isThemePreference(value: unknown): value is ThemePreference {
	return value === "system" || value === "light" || value === "dark";
}

function getLocalStorage(): Storage | null {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
}

export function readThemePreference(
	storage: Storage | null = getLocalStorage(),
): ThemePreference {
	if (!storage) return "system";
	const raw = readUiStorageValue(storage, THEME_STORAGE_KEY);
	return isThemePreference(raw) ? raw : "system";
}

export function getSystemPrefersDark(): boolean {
	if (
		typeof window === "undefined" ||
		typeof window.matchMedia !== "function"
	) {
		return false;
	}
	return window.matchMedia(COLOR_SCHEME_QUERY).matches;
}

export function resolveTheme(
	preference: ThemePreference,
	systemPrefersDark: boolean,
): ResolvedTheme {
	if (preference === "light" || preference === "dark") return preference;
	return systemPrefersDark ? "dark" : "light";
}

export type ThemeRootElement = {
	classList: { toggle: (token: string, force?: boolean) => boolean };
	dataset: { theme?: string };
	style: { colorScheme: string };
};

export function applyResolvedTheme(
	resolved: ResolvedTheme,
	root: ThemeRootElement | undefined = typeof document === "undefined"
		? undefined
		: document.documentElement,
): void {
	if (!root) return;
	root.classList.toggle("dark", resolved === "dark");
	root.dataset.theme = resolved;
	root.style.colorScheme = resolved;
}

function syncTheme(
	preference: ThemePreference,
	systemPrefersDark: boolean = getSystemPrefersDark(),
): ResolvedTheme {
	const resolved = resolveTheme(preference, systemPrefersDark);
	setThemePreferenceSignal(preference);
	setResolvedThemeSignal(resolved);
	applyResolvedTheme(resolved);
	return resolved;
}

/**
 * Updates the active theme preference, applies it immediately to the document,
 * and persists it to localStorage when available. Returns whether persistence
 * succeeded.
 */
export function setThemePreference(
	next: ThemePreference,
	storage: Storage | null = getLocalStorage(),
): boolean {
	syncTheme(next);
	if (!storage) return false;
	try {
		storage.setItem(THEME_STORAGE_KEY, next);
		return true;
	} catch {
		return false;
	}
}

let activeThemeCleanup: (() => void) | null = null;

/**
 * Reads the persisted theme preference, applies it immediately, and keeps it
 * synchronized with OS color-scheme changes and cross-tab storage updates.
 * Re-initializing automatically cleans up any previous listeners so only one
 * subscription remains active.
 */
export function initializeTheme(): () => void {
	activeThemeCleanup?.();
	activeThemeCleanup = null;

	if (typeof window === "undefined") return () => {};
	const media =
		typeof window.matchMedia === "function"
			? window.matchMedia(COLOR_SCHEME_QUERY)
			: null;
	const applyCurrent = () => {
		const preference = readThemePreference();
		syncTheme(preference, media?.matches ?? false);
	};
	applyCurrent();

	const handleMediaChange = (event: MediaQueryListEvent) => {
		if (themePreferenceSignal() === "system") {
			syncTheme("system", event.matches);
		}
	};
	const handleStorage = (event: StorageEvent) => {
		if (event.key === null || event.key === THEME_STORAGE_KEY) {
			applyCurrent();
		}
	};

	media?.addEventListener("change", handleMediaChange);
	window.addEventListener("storage", handleStorage);

	let cleanedUp = false;
	const cleanup = () => {
		if (cleanedUp) return;
		cleanedUp = true;
		media?.removeEventListener("change", handleMediaChange);
		window.removeEventListener("storage", handleStorage);
		if (activeThemeCleanup === cleanup) {
			activeThemeCleanup = null;
		}
	};
	activeThemeCleanup = cleanup;
	return cleanup;
}
