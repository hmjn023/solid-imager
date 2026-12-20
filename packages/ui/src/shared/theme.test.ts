import { flush } from "solid-js";
import { describe, expect, it } from "vitest";
import {
	applyResolvedTheme,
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
