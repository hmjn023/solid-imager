// @ts-expect-error -- Vitest executes this test in Node; packages/ui omits @types/node for browser code.
import { runInNewContext } from "node:vm";
import { flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import {
	applyResolvedTheme,
	initializeTheme,
	isThemePreference,
	readThemePreference,
	resolveTheme,
	setThemePreference,
	THEME_INIT_SCRIPT,
	THEME_STORAGE_KEY,
	themePreference,
	resolvedTheme,
} from "./theme";
import { UI_STORAGE_KEYS } from "./ui-storage";

class MemoryStorage implements Storage {
	private readonly values = new Map<string, string>();
	get length(): number {
		return this.values.size;
	}
	clear(): void {
		this.values.clear();
	}
	getItem(key: string): string | null {
		return this.values.get(key) ?? null;
	}
	key(index: number): string | null {
		return [...this.values.keys()][index] ?? null;
	}
	removeItem(key: string): void {
		this.values.delete(key);
	}
	setItem(key: string, value: string): void {
		this.values.set(key, value);
	}
}

class ThrowingStorage extends MemoryStorage {
	override setItem(): void {
		throw new Error("storage blocked");
	}
	override getItem(): string | null {
		throw new Error("storage blocked");
	}
}

describe("theme helpers", () => {
	it("uses the canonical UI storage key and embeds it in the init script", () => {
		expect(THEME_STORAGE_KEY).toBe(UI_STORAGE_KEYS.theme);
		expect(THEME_INIT_SCRIPT).toContain(JSON.stringify(UI_STORAGE_KEYS.theme));
		expect(THEME_INIT_SCRIPT).toContain("prefers-color-scheme: dark");
	});

	it("validates theme preference values", () => {
		expect(isThemePreference("system")).toBe(true);
		expect(isThemePreference("light")).toBe(true);
		expect(isThemePreference("dark")).toBe(true);
		expect(isThemePreference("sepia")).toBe(false);
		expect(isThemePreference(null)).toBe(false);
	});

	it("resolves theme preference against system color scheme", () => {
		expect(resolveTheme("light", true)).toBe("light");
		expect(resolveTheme("dark", false)).toBe("dark");
		expect(resolveTheme("system", true)).toBe("dark");
		expect(resolveTheme("system", false)).toBe("light");
	});

	it("reads stored preference and falls back to system on missing, invalid, or blocked storage", () => {
		const storage = new MemoryStorage();
		expect(readThemePreference(storage)).toBe("system");

		storage.setItem(THEME_STORAGE_KEY, "dark");
		expect(readThemePreference(storage)).toBe("dark");

		storage.setItem(THEME_STORAGE_KEY, "invalid");
		expect(readThemePreference(storage)).toBe("system");

		expect(readThemePreference(new ThrowingStorage())).toBe("system");
		expect(readThemePreference(null)).toBe("system");
	});

	it("applies dark class, data-theme, and color-scheme to a root element", () => {
		const classes = new Set<string>();
		const dataset: Record<string, string | undefined> = {};
		const style = { colorScheme: "" };
		const fakeRoot = {
			classList: {
				toggle(name: string, force?: boolean) {
					if (force) classes.add(name);
					else classes.delete(name);
					return force ?? false;
				},
			},
			dataset,
			style,
		};

		applyResolvedTheme("dark", fakeRoot);
		expect(classes.has("dark")).toBe(true);
		expect(dataset.theme).toBe("dark");
		expect(style.colorScheme).toBe("dark");

		applyResolvedTheme("light", fakeRoot);
		expect(classes.has("dark")).toBe(false);
		expect(dataset.theme).toBe("light");
		expect(style.colorScheme).toBe("light");
	});

	it("persists preferences and reports failure when storage throws", () => {
		const storage = new MemoryStorage();
		expect(setThemePreference("dark", storage)).toBe(true);
		flush();
		expect(storage.getItem(THEME_STORAGE_KEY)).toBe("dark");
		expect(themePreference()).toBe("dark");
		expect(resolvedTheme()).toBe("dark");

		expect(setThemePreference("light", new ThrowingStorage())).toBe(false);
		flush();
		expect(themePreference()).toBe("light");
		expect(resolvedTheme()).toBe("light");
	});
});

type GlobalKey = "document" | "localStorage" | "window";

const globalRestorers: (() => void)[] = [];

function stubGlobal(key: GlobalKey, value: unknown): void {
	const previous = Object.getOwnPropertyDescriptor(globalThis, key);
	Object.defineProperty(globalThis, key, {
		configurable: true,
		writable: true,
		value,
	});
	globalRestorers.push(() => {
		if (previous) {
			Object.defineProperty(globalThis, key, previous);
		} else {
			Reflect.deleteProperty(globalThis, key);
		}
	});
}

function createFakeRoot() {
	const classes = new Set<string>();
	const dataset: Record<string, string | undefined> = {};
	const style = { colorScheme: "" };
	return {
		classes,
		dataset,
		style,
		element: {
			classList: {
				toggle(name: string, force?: boolean) {
					if (force) classes.add(name);
					else classes.delete(name);
					return force ?? false;
				},
			},
			dataset,
			style,
		},
	};
}

function createFakeWindow(initialPrefersDark: boolean) {
	let matches = initialPrefersDark;
	const mediaListeners = new Set<(event: { matches: boolean }) => void>();
	const storageListeners = new Set<(event: { key: string | null }) => void>();

	const mediaQueryList = {
		get matches() {
			return matches;
		},
		addEventListener(
			type: string,
			listener: (event: { matches: boolean }) => void,
		) {
			if (type === "change") mediaListeners.add(listener);
		},
		removeEventListener(
			type: string,
			listener: (event: { matches: boolean }) => void,
		) {
			if (type === "change") mediaListeners.delete(listener);
		},
	};

	return {
		mediaListeners,
		storageListeners,
		emitMediaChange(nextMatches: boolean) {
			matches = nextMatches;
			for (const listener of mediaListeners) {
				listener({ matches: nextMatches });
			}
		},
		emitStorage(key: string | null) {
			for (const listener of storageListeners) {
				listener({ key });
			}
		},
		windowObj: {
			matchMedia: () => mediaQueryList,
			addEventListener(
				type: string,
				listener: (event: { key: string | null }) => void,
			) {
				if (type === "storage") storageListeners.add(listener);
			},
			removeEventListener(
				type: string,
				listener: (event: { key: string | null }) => void,
			) {
				if (type === "storage") storageListeners.delete(listener);
			},
		},
	};
}

afterEach(() => {
	while (globalRestorers.length > 0) {
		globalRestorers.pop()?.();
	}
});

describe("initializeTheme", () => {
	it("applies the persisted theme on initial run and handles blocked localStorage", () => {
		const root = createFakeRoot();
		const fakeWindow = createFakeWindow(true);
		const storage = new MemoryStorage();
		storage.setItem(THEME_STORAGE_KEY, "dark");

		stubGlobal("document", { documentElement: root.element });
		stubGlobal("window", fakeWindow.windowObj);
		stubGlobal("localStorage", storage);

		const cleanup = initializeTheme();
		flush();
		try {
			expect(root.classes.has("dark")).toBe(true);
			expect(root.dataset.theme).toBe("dark");
			expect(root.style.colorScheme).toBe("dark");
			expect(themePreference()).toBe("dark");
			expect(resolvedTheme()).toBe("dark");

			stubGlobal("localStorage", new ThrowingStorage());
			const cleanupBlocked = initializeTheme();
			flush();
			expect(themePreference()).toBe("system");
			expect(resolvedTheme()).toBe("dark");
			expect(root.classes.has("dark")).toBe(true);
			cleanupBlocked();
		} finally {
			cleanup();
		}
	});

	it("handles a throwing localStorage getter without crashing", () => {
		const root = createFakeRoot();
		const fakeWindow = createFakeWindow(false);
		const previous = Object.getOwnPropertyDescriptor(
			globalThis,
			"localStorage",
		);
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			get() {
				throw new Error("SecurityError");
			},
		});
		globalRestorers.push(() => {
			if (previous) {
				Object.defineProperty(globalThis, "localStorage", previous);
			} else {
				Reflect.deleteProperty(globalThis, "localStorage");
			}
		});
		stubGlobal("document", { documentElement: root.element });
		stubGlobal("window", fakeWindow.windowObj);

		const cleanup = initializeTheme();
		flush();
		try {
			expect(themePreference()).toBe("system");
			expect(resolvedTheme()).toBe("light");
			expect(root.classes.has("dark")).toBe(false);
		} finally {
			cleanup();
		}
	});

	it("cleans up previous listeners on re-initialization and prevents duplicate subscriptions", () => {
		const root = createFakeRoot();
		const fakeWindow = createFakeWindow(false);
		const storage = new MemoryStorage();

		stubGlobal("document", { documentElement: root.element });
		stubGlobal("window", fakeWindow.windowObj);
		stubGlobal("localStorage", storage);

		const firstCleanup = initializeTheme();
		expect(fakeWindow.mediaListeners.size).toBe(1);
		expect(fakeWindow.storageListeners.size).toBe(1);

		const secondCleanup = initializeTheme();
		expect(fakeWindow.mediaListeners.size).toBe(1);
		expect(fakeWindow.storageListeners.size).toBe(1);

		// Calling the superseded cleanup must not detach the active subscription.
		firstCleanup();
		expect(fakeWindow.mediaListeners.size).toBe(1);
		expect(fakeWindow.storageListeners.size).toBe(1);

		fakeWindow.emitMediaChange(true);
		flush();
		expect(resolvedTheme()).toBe("dark");
		expect(root.classes.has("dark")).toBe(true);

		// Unrelated storage key must be ignored.
		storage.setItem("other-key", "dark");
		fakeWindow.emitStorage("other-key");
		flush();
		expect(themePreference()).toBe("system");

		// Matching storage key updates preference and ignores OS changes when explicit.
		storage.setItem(THEME_STORAGE_KEY, "light");
		fakeWindow.emitStorage(THEME_STORAGE_KEY);
		flush();
		expect(themePreference()).toBe("light");
		expect(resolvedTheme()).toBe("light");
		expect(root.classes.has("dark")).toBe(false);

		fakeWindow.emitMediaChange(true);
		flush();
		expect(resolvedTheme()).toBe("light");

		// Null key (storage.clear()) re-reads storage.
		storage.clear();
		fakeWindow.emitStorage(null);
		flush();
		expect(themePreference()).toBe("system");
		expect(resolvedTheme()).toBe("dark");

		secondCleanup();
		expect(fakeWindow.mediaListeners.size).toBe(0);
		expect(fakeWindow.storageListeners.size).toBe(0);
	});
});

describe("THEME_INIT_SCRIPT", () => {
	function runInitScript(storage: Storage, prefersDark: boolean) {
		const root = createFakeRoot();
		runInNewContext(THEME_INIT_SCRIPT, {
			localStorage: storage,
			window: { matchMedia: () => ({ matches: prefersDark }) },
			document: { documentElement: root.element },
		});
		return root;
	}

	it("applies saved dark and light preferences before first paint", () => {
		const darkStorage = new MemoryStorage();
		darkStorage.setItem(THEME_STORAGE_KEY, "dark");
		const darkRoot = runInitScript(darkStorage, false);
		expect(darkRoot.classes.has("dark")).toBe(true);
		expect(darkRoot.dataset.theme).toBe("dark");
		expect(darkRoot.style.colorScheme).toBe("dark");

		const lightStorage = new MemoryStorage();
		lightStorage.setItem(THEME_STORAGE_KEY, "light");
		const lightRoot = runInitScript(lightStorage, true);
		expect(lightRoot.classes.has("dark")).toBe(false);
		expect(lightRoot.dataset.theme).toBe("light");
		expect(lightRoot.style.colorScheme).toBe("light");
	});

	it("falls back to system preference when storage is empty or invalid", () => {
		const emptyStorage = new MemoryStorage();
		expect(runInitScript(emptyStorage, true).dataset.theme).toBe("dark");
		expect(runInitScript(emptyStorage, false).dataset.theme).toBe("light");

		const invalidStorage = new MemoryStorage();
		invalidStorage.setItem(THEME_STORAGE_KEY, "sepia");
		expect(runInitScript(invalidStorage, true).dataset.theme).toBe("dark");
		expect(runInitScript(invalidStorage, false).dataset.theme).toBe("light");
	});

	it("swallows storage errors safely without throwing", () => {
		const root = runInitScript(new ThrowingStorage(), true);
		expect(root.dataset.theme).toBeUndefined();
	});
});
