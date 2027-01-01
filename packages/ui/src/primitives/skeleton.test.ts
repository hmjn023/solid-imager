import { afterEach, describe, expect, it } from "vitest";
import {
	getMediaGridClassName,
	getMediaGridColumnCount,
	getMediaGridGapPx,
	getRootFontSizePx,
	MEDIA_GRID_DENSITY_VALUES,
	parseMediaGridDensity,
	type MediaGridDensity,
} from "./media-grid-layout";

type Restorer = () => void;

const restorers: Restorer[] = [];

function stubGlobal(name: "document" | "getComputedStyle", value: unknown) {
	const previous = Object.getOwnPropertyDescriptor(globalThis, name);
	Object.defineProperty(globalThis, name, {
		configurable: true,
		writable: true,
		value,
	});
	restorers.push(() => {
		if (previous) {
			Object.defineProperty(globalThis, name, previous);
		} else {
			Reflect.deleteProperty(globalThis, name);
		}
	});
}

function parseGridClassBreakpoints(className: string): {
	baseColumns: number;
	rules: { minWidthRem: number; columns: number }[];
} {
	const baseMatch = /(?:^|\s)grid-cols-(\d+)(?:\s|$)/.exec(className);
	if (!baseMatch) {
		throw new Error(`Missing base grid-cols-* class in "${className}"`);
	}
	const rules: { minWidthRem: number; columns: number }[] = [];
	const queryPattern = /@\[(\d+(?:\.\d+)?)rem\]:grid-cols-(\d+)/g;
	for (const match of className.matchAll(queryPattern)) {
		rules.push({
			minWidthRem: Number(match[1]),
			columns: Number(match[2]),
		});
	}
	rules.sort((a, b) => a.minWidthRem - b.minWidthRem);
	return {
		baseColumns: Number(baseMatch[1]),
		rules,
	};
}

afterEach(() => {
	while (restorers.length > 0) {
		restorers.pop()?.();
	}
});

describe("media grid density helpers", () => {
	const limits = { compact: [3, 12], default: [2, 8], large: [2, 5] } as const;

	it("parses density values and falls back to default", () => {
		expect(parseMediaGridDensity("compact")).toBe("compact");
		expect(parseMediaGridDensity("large")).toBe("large");
		expect(parseMediaGridDensity("default")).toBe("default");
		expect(parseMediaGridDensity("unknown")).toBe("default");
		expect(parseMediaGridDensity(null)).toBe("default");
		expect(parseMediaGridDensity(undefined)).toBe("default");
	});

	it("keeps each density within its column limits across widths and root font sizes", () => {
		const rootFontSizes = [12, 16, 20, 24];
		const widths = [
			0, 240, 320, 360, 480, 640, 768, 960, 1024, 1280, 1536, 1920, 3840,
		];

		for (const density of MEDIA_GRID_DENSITY_VALUES) {
			for (const rootFontSize of rootFontSizes) {
				for (const width of widths) {
					const columns = getMediaGridColumnCount(width, density, rootFontSize);
					expect(columns).toBeGreaterThanOrEqual(limits[density][0]);
					expect(columns).toBeLessThanOrEqual(limits[density][1]);
				}
			}
		}
	});

	it("matches JS column breakpoints to CSS rem container queries across standard and non-standard root font sizes", () => {
		const rootFontSizes = [12, 16, 20, 24];

		for (const density of MEDIA_GRID_DENSITY_VALUES) {
			const parsed = parseGridClassBreakpoints(getMediaGridClassName(density));
			expect(parsed.baseColumns).toBeGreaterThanOrEqual(limits[density][0]);
			expect(parsed.baseColumns).toBeLessThanOrEqual(limits[density][1]);

			for (const rootFontSize of rootFontSizes) {
				expect(getMediaGridColumnCount(0, density, rootFontSize)).toBe(
					parsed.baseColumns,
				);
				for (let index = 0; index < parsed.rules.length; index++) {
					const rule = parsed.rules[index];
					expect(rule.columns).toBeGreaterThanOrEqual(limits[density][0]);
					expect(rule.columns).toBeLessThanOrEqual(limits[density][1]);
					const thresholdPx = rule.minWidthRem * rootFontSize;
					const expectedBelow =
						index === 0 ? parsed.baseColumns : parsed.rules[index - 1].columns;
					expect(
						getMediaGridColumnCount(thresholdPx - 1, density, rootFontSize),
					).toBe(expectedBelow);
					expect(
						getMediaGridColumnCount(thresholdPx, density, rootFontSize),
					).toBe(rule.columns);
				}
			}
		}
	});

	it("preserves monotonic density ordering (compact > default >= large)", () => {
		const densities: readonly MediaGridDensity[] = [
			"compact",
			"default",
			"large",
		];
		expect(densities).toEqual(MEDIA_GRID_DENSITY_VALUES);

		for (let width = 0; width <= 3840; width += 32) {
			const compact = getMediaGridColumnCount(width, "compact", 16);
			const defaultCols = getMediaGridColumnCount(width, "default", 16);
			const large = getMediaGridColumnCount(width, "large", 16);
			expect(compact).toBeGreaterThan(defaultCols);
			expect(defaultCols).toBeGreaterThanOrEqual(large);
		}
	});

	it.each([
		[1535, 8],
		[1536, 10],
		[2047, 10],
		[2048, 12],
		[3600, 12],
	])(
		"uses distinct compact columns at %ipx of grid width",
		(width, columns) => {
			expect(getMediaGridColumnCount(width, "compact", 16)).toBe(columns);
		},
	);

	it("shifts breakpoints proportionally when root font size is 20px vs 16px", () => {
		// 48rem is 768px at 16px root, 960px at 20px root.
		expect(getMediaGridColumnCount(800, "default", 16)).toBe(5);
		expect(getMediaGridColumnCount(800, "default", 20)).toBe(4);
		expect(getMediaGridColumnCount(960, "default", 20)).toBe(5);
	});

	it("falls back to 16px for invalid root font sizes and SSR environments", () => {
		expect(getRootFontSizePx()).toBe(16);
		expect(getMediaGridColumnCount(768, "default", 0)).toBe(5);
		expect(getMediaGridColumnCount(768, "default", -12)).toBe(5);
		expect(getMediaGridColumnCount(768, "default", Number.NaN)).toBe(5);
		expect(
			getMediaGridColumnCount(768, "default", Number.POSITIVE_INFINITY),
		).toBe(5);

		const fakeRoot = {};
		stubGlobal("document", { documentElement: fakeRoot });
		stubGlobal("getComputedStyle", () => ({ fontSize: "20px" }));
		expect(getRootFontSizePx()).toBe(20);
		expect(getMediaGridColumnCount(800, "default")).toBe(4);

		stubGlobal("getComputedStyle", () => ({ fontSize: "invalid" }));
		expect(getRootFontSizePx()).toBe(16);
	});

	it("scales grid gap from rem values according to rootFontSizePx and falls back to 16px on invalid values", () => {
		// compact: gap-2 (0.5rem), default: gap-3 (0.75rem), large: gap-4 (1rem)
		expect(getMediaGridGapPx("compact", 16)).toBe(8);
		expect(getMediaGridGapPx("default", 16)).toBe(12);
		expect(getMediaGridGapPx("large", 16)).toBe(16);

		expect(getMediaGridGapPx("compact", 20)).toBe(10);
		expect(getMediaGridGapPx("default", 20)).toBe(15);
		expect(getMediaGridGapPx("large", 20)).toBe(20);

		expect(getMediaGridGapPx("compact", 0)).toBe(8);
		expect(getMediaGridGapPx("default", -12)).toBe(12);
		expect(getMediaGridGapPx("large", Number.NaN)).toBe(16);
		expect(getMediaGridGapPx("default", Number.POSITIVE_INFINITY)).toBe(12);

		const fakeRoot = {};
		stubGlobal("document", { documentElement: fakeRoot });
		stubGlobal("getComputedStyle", () => ({ fontSize: "20px" }));
		expect(getMediaGridGapPx("default")).toBe(15);
	});
});
