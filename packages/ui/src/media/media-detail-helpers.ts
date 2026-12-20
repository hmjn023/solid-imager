import type { JSX } from "@solidjs/web";
import { type Accessor, children, createContext } from "solid-js";
import type { ShortcutPreferences } from "../shortcuts/preferences-provider";

// Keep in sync with @[50rem]/detail container query.
export const DETAIL_TWO_PANE_MIN_REM = 50;
const DEFAULT_ROOT_FONT_SIZE_PX = 16;

export type DetailPanel = "metadata" | "related";

export const MediaDetailMetadataActiveContext = createContext<
	Accessor<boolean>
>(() => true);

/** Resolves the sidebar subtree inside the active owner so enclosing context providers propagate to its descendants. */
export function MediaDetailOwnedSidebar(props: {
	sidebar: JSX.Element;
	children: (sidebar: Accessor<JSX.Element>) => JSX.Element;
}): JSX.Element {
	const sidebar = children(() => props.sidebar);
	return props.children(sidebar);
}

export type DetailShortcutPreferences = Pick<
	ShortcutPreferences,
	"characterKeysSuspended" | "isSuspended" | "isRecording"
>;

export type DetailShortcutEvent = Pick<
	KeyboardEvent,
	| "key"
	| "code"
	| "repeat"
	| "defaultPrevented"
	| "isComposing"
	| "altKey"
	| "ctrlKey"
	| "metaKey"
	| "shiftKey"
	| "target"
>;

/** Computes the pixel threshold matching `@[50rem]/detail` from a CSS font-size string. */
export function resolveDetailTwoPaneMinWidth(
	fontSize: string | null | undefined,
): number {
	const parsed = fontSize ? Number.parseFloat(fontSize) : Number.NaN;
	const rootFontSize =
		Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_ROOT_FONT_SIZE_PX;
	return DETAIL_TWO_PANE_MIN_REM * rootFontSize;
}

/** Returns the pixel threshold matching `@[50rem]/detail` for the current root font size. */
export function getDetailTwoPaneMinWidth(
	rootElement: Element | null | undefined = typeof document !== "undefined"
		? document.documentElement
		: undefined,
): number {
	if (
		!rootElement ||
		typeof window === "undefined" ||
		typeof window.getComputedStyle !== "function"
	) {
		return DETAIL_TWO_PANE_MIN_REM * DEFAULT_ROOT_FONT_SIZE_PX;
	}
	return resolveDetailTwoPaneMinWidth(
		window.getComputedStyle(rootElement).fontSize,
	);
}

/** Returns whether metadata shortcuts should be active for the current panel and transition state. */
export function isDetailMetadataActive(options: {
	inert?: boolean;
	mobilePanels: boolean;
	panel: DetailPanel;
}): boolean {
	return (
		!options.inert && (!options.mobilePanels || options.panel === "metadata")
	);
}

/** Returns true when a single-key detail shortcut should be ignored. */
export function shouldIgnoreDetailShortcut(
	event: DetailShortcutEvent,
	options?: {
		allowWhenDialogOpen?: boolean;
		ignoreButtons?: boolean;
		characterKey?: boolean;
		preferences?: DetailShortcutPreferences;
	},
): boolean {
	if (
		event.repeat ||
		event.defaultPrevented ||
		event.isComposing ||
		event.altKey ||
		event.ctrlKey ||
		event.metaKey ||
		event.shiftKey
	) {
		return true;
	}
	const preferences = options?.preferences;
	if (preferences) {
		if (preferences.isRecording()) {
			return true;
		}
		if (!options?.allowWhenDialogOpen && preferences.isSuspended()) {
			return true;
		}
		const isCharacterKey =
			options?.characterKey ??
			(event.key.length === 1 || event.code === "Space");
		if (isCharacterKey && preferences.characterKeysSuspended()) {
			return true;
		}
	}
	if (
		typeof document !== "undefined" &&
		document.querySelector("[data-detail-transitioning]")
	) {
		return true;
	}
	if (
		!options?.allowWhenDialogOpen &&
		typeof document !== "undefined" &&
		document.querySelector('[role="dialog"], [role="alertdialog"]')
	) {
		return true;
	}
	if (typeof Element !== "undefined" && event.target instanceof Element) {
		const selector = options?.ignoreButtons
			? "input, textarea, select, button, a, [contenteditable], video, audio, media-controller, [role='textbox'], [role='slider'], [role='spinbutton'], [role='button'], [role='link']"
			: "input, textarea, select, [contenteditable], video, audio, media-controller, [role='textbox'], [role='slider'], [role='spinbutton']";
		if (event.target.closest(selector)) {
			return true;
		}
	}
	return false;
}
