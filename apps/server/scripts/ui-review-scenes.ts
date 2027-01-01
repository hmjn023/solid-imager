export const additionalProfiles = [
	{ width: 1024, height: 768, label: "タブレット", fontSize: 16 },
	{ width: 844, height: 390, label: "横向きスマホ", fontSize: 16 },
	{ width: 412, height: 915, label: "文字拡大150%", fontSize: 24 },
	{ width: 430, height: 932, label: "文字拡大200%", fontSize: 32 },
];

export const profileFor = (width: number) =>
	additionalProfiles.find((profile) => profile.width === width);
export const viewports = [
	...additionalProfiles.map(({ width, height }) => ({ width, height })),
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 },
	{ width: 360, height: 568 },
	{ width: 320, height: 568 },
];
export function selectedViewports(width = process.env.UI_REVIEW_WIDTH) {
	if (!width) return viewports;
	const selected = viewports.filter((item) => String(item.width) === width);
	if (!selected.length) throw Error("Unknown UI_REVIEW_WIDTH: " + width);
	return selected;
}

export const journeyScenes = [
	"find",
	"filterOpen",
	"filterDraft",
	"filterPresets",
	"filterApplied",
	"filterCleared",
	"matches",
	"opened",
	"tagSection",
	"editTag",
	"draftTag",
	"savedTag",
	"returned",
	"longOpened",
	"longDraft",
	"longSaved",
	"imeSearch",
	"imeSearched",
	"imeFilename",
	"imeApplied",
	"imeQuickFilename",
	"imeQuickApplied",
	"imeTag",
	"imeAdded",
	"imeTagQuickAdd",
	"imeTagQuickSaved",
	"imeTagDirect",
	"imeTagDirectSaved",
	"enOpened",
	"enTagDraft",
	"enTagSaved",
	"jaName",
	"jaNameReveal",
	"jaNameCopied",
	"jaNamePath",
	"enName",
	"enNameReveal",
	"enNameCopied",
	"enNamePath",
	"regionTools",
	"regionEmpty",
	"regionPending",
	"regionList",
	"regionBulk",
	"regionPartial",
	"regionSaved",
	"regionEnglishBulk",
	"regionEnglishEditor",
] as const;
export const scenes = [
	"collection",
	"tile",
	"focus",
	"tileMenu",
	"bulk",
	"search",
	"detail",
	"detailMenu",
	"inspector",
	"relations",
	"tags",
	"record",
	"register",
	"presets",
	"presetMenu",
	"drawer",
	...journeyScenes,
] as const;
export const keyboardScenes = [
	"filterOverlay",
	"filterResize",
	"tagOverlay",
	"tagResize",
	"enTagOverlay",
	"enTagResize",
] as const;
export type Scene = (typeof scenes)[number] | (typeof keyboardScenes)[number];

export function keyboardHeight(width: number) {
	return profileFor(width) || width >= 768 ? 0 : width >= 390 ? 300 : 248;
}

export function journeyScenesFor(width: number) {
	return keyboardHeight(width)
		? [...journeyScenes, ...keyboardScenes]
		: journeyScenes;
}

export function scenesFor(width: number) {
	return keyboardHeight(width) ? [...scenes, ...keyboardScenes] : scenes;
}

export function reviewDirectory() {
	const dir = process.env.UI_REVIEW_DIR;
	if (!dir) throw new Error("Use bun run review:ui");
	return dir;
}
