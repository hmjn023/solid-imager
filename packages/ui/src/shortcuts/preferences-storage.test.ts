import { describe, expect, it } from "vitest";

import { DEFAULT_SHORTCUT_BINDINGS, SHORTCUT_DEFINITIONS } from "./definitions";
import {
	findShortcutConflict,
	normalizeShortcutBinding,
	parseShortcutBinding,
	parseShortcutPreferencesPayload,
	parseStoredShortcutPreferences,
	SHORTCUT_PREFERENCES_VERSION,
	serializeShortcutPreferences,
} from "./preferences-storage";

describe("shortcut preference storage", () => {
	it("parses a versioned payload and merges missing defaults", () => {
		const bindings = parseStoredShortcutPreferences(
			JSON.stringify({
				version: SHORTCUT_PREFERENCES_VERSION,
				bindings: {
					commandPalette: "ctrl+shift+p",
					focusSearch: null,
				},
			}),
			"windows",
		);

		expect(bindings.commandPalette).toBe("Mod+Shift+P");
		expect(bindings.focusSearch).toBeNull();
		expect(bindings.goJobs).toBe(DEFAULT_SHORTCUT_BINDINGS.goJobs);
	});

	it("uses defaults for unsupported stored formats", () => {
		expect(
			parseShortcutPreferencesPayload({
				version: 0,
				shortcuts: { toggleSidebar: "Control+Shift+B" },
			}),
		).toEqual(DEFAULT_SHORTCUT_BINDINGS);
		expect(parseShortcutPreferencesPayload({ viewGrid: "G" })).toEqual(
			DEFAULT_SHORTCUT_BINDINGS,
		);
	});

	it("falls back to defaults for malformed payloads and invalid bindings", () => {
		expect(parseStoredShortcutPreferences("{broken json")).toEqual(
			DEFAULT_SHORTCUT_BINDINGS,
		);
		expect(
			parseShortcutPreferencesPayload({
				version: 1,
				bindings: {
					commandPalette: 42,
					focusSearch: "",
					viewGrid: "F25",
				},
			}),
		).toEqual(DEFAULT_SHORTCUT_BINDINGS);
		expect(
			parseShortcutPreferencesPayload({ version: 999, bindings: {} }),
		).toEqual(DEFAULT_SHORTCUT_BINDINGS);
	});

	it("clears all overrides on reset", () => {
		const serialized = serializeShortcutPreferences(DEFAULT_SHORTCUT_BINDINGS);
		const parsed: unknown = JSON.parse(serialized);

		expect(parsed).toEqual({
			version: SHORTCUT_PREFERENCES_VERSION,
			bindings: {},
		});
	});
	it("compacts full v1 snapshots and preserves disabled and remapped keys", () => {
		const legacy = {
			...DEFAULT_SHORTCUT_BINDINGS,
			focusSearch: null,
			viewGrid: "G",
		};
		const bindings = parseStoredShortcutPreferences(
			JSON.stringify({ version: 1, bindings: legacy }),
		);
		const stored = serializeShortcutPreferences(bindings);
		expect(JSON.parse(stored)).toEqual({
			version: 1,
			bindings: { focusSearch: null, viewGrid: "G" },
		});
		expect(parseStoredShortcutPreferences(stored)).toEqual(bindings);
	});

	it("omits platform aliases of defaults and keeps other overrides on reset", () => {
		const stored = serializeShortcutPreferences(
			{
				...DEFAULT_SHORTCUT_BINDINGS,
				commandPalette: "Meta+K",
				viewGrid: null,
			},
			"mac",
		);
		expect(JSON.parse(stored)).toEqual({
			version: 1,
			bindings: { viewGrid: null },
		});
	});
});

describe("shortcut normalization and conflicts", () => {
	it.each(["NonConvert", "Convert", "MediaPlayPause", "AudioVolumeUp"])(
		"accepts the recorder's %s key name",
		(key) => {
			expect(parseShortcutBinding(key)).toEqual({ valid: true, binding: key });
		},
	);

	it("normalizes aliases using the selected platform", () => {
		expect(normalizeShortcutBinding("Control+K", "windows")).toBe("Mod+K");
		expect(normalizeShortcutBinding("Meta+K", "mac")).toBe("Mod+K");
		expect(parseShortcutBinding("shift+control+k", "windows")).toEqual({
			valid: true,
			binding: "Mod+Shift+K",
		});
	});

	it("finds normalized conflicts in the same application scope", () => {
		const conflict = findShortcutConflict(
			DEFAULT_SHORTCUT_BINDINGS,
			"commandPalette",
			"Control+B",
			"windows",
		);

		expect(conflict).toEqual({
			shortcutId: "toggleSidebar",
			label: SHORTCUT_DEFINITIONS.toggleSidebar.label,
			binding: "Mod+B",
		});
	});

	it("ignores the edited shortcut and disabled candidates", () => {
		expect(
			findShortcutConflict(
				DEFAULT_SHORTCUT_BINDINGS,
				"commandPalette",
				"Mod+K",
			),
		).toBeNull();
		expect(
			findShortcutConflict(DEFAULT_SHORTCUT_BINDINGS, "commandPalette", null),
		).toBeNull();
	});
});
