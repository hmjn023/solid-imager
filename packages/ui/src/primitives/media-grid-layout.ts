export type MediaGridDensity = "compact" | "default" | "large";

export const MEDIA_GRID_DENSITY_VALUES = [
	"compact",
	"default",
	"large",
] as const satisfies readonly MediaGridDensity[];

export function parseMediaGridDensity(
	value: string | null | undefined,
): MediaGridDensity {
	if (value === "compact" || value === "large") return value;
	return "default";
}

type MediaGridBreakpoint = readonly [minWidthRem: number, columns: number];

const DEFAULT_ROOT_FONT_SIZE_PX = 16;

const MEDIA_GRID_BREAKPOINTS: Record<
	MediaGridDensity,
	{
		baseColumns: number;
		className: string;
		gapRem: number;
		rules: readonly MediaGridBreakpoint[];
	}
> = {
	compact: {
		baseColumns: 3,
		className:
			"grid grid-cols-3 gap-2 @[30rem]:grid-cols-4 @[40rem]:grid-cols-5 @[48rem]:grid-cols-6 @[64rem]:grid-cols-8 @[96rem]:grid-cols-10 @[128rem]:grid-cols-12",
		gapRem: 0.5,
		// Ordered descending to match the largest active container query.
		rules: [
			[128, 12],
			[96, 10],
			[64, 8],
			[48, 6],
			[40, 5],
			[30, 4],
		],
	},
	default: {
		baseColumns: 2,
		className:
			"grid grid-cols-2 gap-3 @[30rem]:grid-cols-3 @[40rem]:grid-cols-4 @[48rem]:grid-cols-5 @[64rem]:grid-cols-6 @[80rem]:grid-cols-7 @[96rem]:grid-cols-8",
		gapRem: 0.75,
		rules: [
			[96, 8],
			[80, 7],
			[64, 6],
			[48, 5],
			[40, 4],
			[30, 3],
		],
	},
	large: {
		baseColumns: 2,
		className:
			"grid grid-cols-2 gap-4 @[48rem]:grid-cols-3 @[64rem]:grid-cols-4 @[80rem]:grid-cols-5",
		gapRem: 1,
		rules: [
			[80, 5],
			[64, 4],
			[48, 3],
		],
	},
};

export const mediaGridClassName = MEDIA_GRID_BREAKPOINTS.default.className;

function normalizeRootFontSizePx(rootFontSizePx: number): number {
	return Number.isFinite(rootFontSizePx) && rootFontSizePx > 0
		? rootFontSizePx
		: DEFAULT_ROOT_FONT_SIZE_PX;
}

export function getRootFontSizePx(): number {
	if (
		typeof document === "undefined" ||
		typeof getComputedStyle !== "function"
	) {
		return DEFAULT_ROOT_FONT_SIZE_PX;
	}
	const parsed = Number.parseFloat(
		getComputedStyle(document.documentElement).fontSize,
	);
	return normalizeRootFontSizePx(parsed);
}

export function getMediaGridClassName(
	density: MediaGridDensity = "default",
): string {
	return MEDIA_GRID_BREAKPOINTS[density].className;
}

export function getMediaGridGapPx(
	density: MediaGridDensity = "default",
	rootFontSizePx: number = getRootFontSizePx(),
): number {
	return (
		MEDIA_GRID_BREAKPOINTS[density].gapRem *
		normalizeRootFontSizePx(rootFontSizePx)
	);
}

export function getMediaGridColumnCount(
	width: number,
	density: MediaGridDensity = "default",
	rootFontSizePx: number = getRootFontSizePx(),
): number {
	const safeRootFontSize = normalizeRootFontSizePx(rootFontSizePx);
	const config = MEDIA_GRID_BREAKPOINTS[density];
	for (const [minWidthRem, columns] of config.rules) {
		if (width >= minWidthRem * safeRootFontSize) {
			return columns;
		}
	}
	return config.baseColumns;
}
