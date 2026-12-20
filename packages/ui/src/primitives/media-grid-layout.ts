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
		rules: readonly MediaGridBreakpoint[];
	}
> = {
	compact: {
		baseColumns: 3,
		className:
			"grid grid-cols-3 gap-2 @[30rem]:grid-cols-4 @[40rem]:grid-cols-5 @[48rem]:grid-cols-6 @[64rem]:grid-cols-8",
		// Ordered descending to match the largest active container query.
		rules: [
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
		rules: [
			[80, 5],
			[64, 4],
			[48, 3],
		],
	},
};

export const mediaGridClassName = MEDIA_GRID_BREAKPOINTS.default.className;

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
	return Number.isFinite(parsed) && parsed > 0
		? parsed
		: DEFAULT_ROOT_FONT_SIZE_PX;
}

export function getMediaGridClassName(
	density: MediaGridDensity = "default",
): string {
	return MEDIA_GRID_BREAKPOINTS[density].className;
}

export function getMediaGridGapPx(
	density: MediaGridDensity = "default",
): number {
	if (density === "compact") return 8;
	if (density === "large") return 16;
	return 12;
}

export function getMediaGridColumnCount(
	width: number,
	density: MediaGridDensity = "default",
	rootFontSizePx: number = getRootFontSizePx(),
): number {
	const safeRootFontSize =
		Number.isFinite(rootFontSizePx) && rootFontSizePx > 0
			? rootFontSizePx
			: DEFAULT_ROOT_FONT_SIZE_PX;
	const config = MEDIA_GRID_BREAKPOINTS[density];
	for (const [minWidthRem, columns] of config.rules) {
		if (width >= minWidthRem * safeRootFontSize) {
			return columns;
		}
	}
	return config.baseColumns;
}
