import {
	type Accessor,
	children,
	createComponent,
	createRoot,
	createSignal,
	flush,
	Show,
	useContext,
} from "solid-js";
import { describe, expect, it } from "vitest";
import {
	type DetailPanel,
	type DetailShortcutEvent,
	getDetailTwoPaneMinWidth,
	isDetailMetadataActive,
	MediaDetailMetadataActiveContext,
	MediaDetailOwnedSidebar,
	resolveDetailTwoPaneMinWidth,
	shouldIgnoreDetailShortcut,
} from "./media-detail-helpers";

function createShortcutEvent(
	key: string,
	init: Partial<DetailShortcutEvent> = {},
): DetailShortcutEvent {
	return {
		key,
		code: init.code ?? (key === " " ? "Space" : key),
		repeat: init.repeat ?? false,
		defaultPrevented: init.defaultPrevented ?? false,
		isComposing: init.isComposing ?? false,
		altKey: init.altKey ?? false,
		ctrlKey: init.ctrlKey ?? false,
		metaKey: init.metaKey ?? false,
		shiftKey: init.shiftKey ?? false,
		target: init.target ?? null,
	};
}

function createPreferences(overrides?: {
	characterKeysSuspended?: boolean;
	isSuspended?: boolean;
	isRecording?: boolean;
}) {
	return {
		characterKeysSuspended: () => overrides?.characterKeysSuspended ?? false,
		isSuspended: () => overrides?.isSuspended ?? false,
		isRecording: () => overrides?.isRecording ?? false,
	};
}

describe("shouldIgnoreDetailShortcut", () => {
	it("allows unmodified single-key shortcuts when preferences are active", () => {
		const preferences = createPreferences();
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("f"), { preferences }),
		).toBe(false);
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("1"), { preferences }),
		).toBe(false);
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("t"), { preferences }),
		).toBe(false);
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent(" "), { preferences }),
		).toBe(false);
	});

	it("suppresses character keys when characterKeysSuspended is enabled", () => {
		const preferences = createPreferences({ characterKeysSuspended: true });
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("f"), { preferences }),
		).toBe(true);
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("3"), { preferences }),
		).toBe(true);
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("t"), { preferences }),
		).toBe(true);
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent(" "), { preferences }),
		).toBe(true);
		// Non-character navigation keys stay enabled under WCAG 2.1.4.
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("ArrowLeft"), {
				preferences,
			}),
		).toBe(false);
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("ArrowRight"), {
				preferences,
			}),
		).toBe(false);
	});

	it("suppresses all detail shortcuts while recording a shortcut", () => {
		const preferences = createPreferences({ isRecording: true });
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("f"), { preferences }),
		).toBe(true);
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("t"), {
				preferences,
				allowWhenDialogOpen: true,
			}),
		).toBe(true);
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("ArrowRight"), {
				preferences,
			}),
		).toBe(true);
	});

	it("suppresses shortcuts when suspended unless allowWhenDialogOpen is set", () => {
		const preferences = createPreferences({ isSuspended: true });
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("f"), { preferences }),
		).toBe(true);
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("ArrowLeft"), {
				preferences,
			}),
		).toBe(true);
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("f"), {
				preferences,
				allowWhenDialogOpen: true,
			}),
		).toBe(false);
	});

	it("ignores repeated, composing, and modified key events", () => {
		const preferences = createPreferences();
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("f", { repeat: true }), {
				preferences,
			}),
		).toBe(true);
		expect(
			shouldIgnoreDetailShortcut(
				createShortcutEvent("t", { isComposing: true }),
				{ preferences },
			),
		).toBe(true);
		expect(
			shouldIgnoreDetailShortcut(createShortcutEvent("f", { ctrlKey: true }), {
				preferences,
			}),
		).toBe(true);
	});
});

describe("isDetailMetadataActive", () => {
	it("enables metadata shortcuts in two-pane mode when not transitioning", () => {
		expect(
			isDetailMetadataActive({
				inert: false,
				mobilePanels: false,
				panel: "related",
			}),
		).toBe(true);
	});

	it("disables metadata shortcuts when the related panel is active on mobile", () => {
		expect(
			isDetailMetadataActive({
				inert: false,
				mobilePanels: true,
				panel: "metadata",
			}),
		).toBe(true);
		expect(
			isDetailMetadataActive({
				inert: false,
				mobilePanels: true,
				panel: "related",
			}),
		).toBe(false);
	});

	it("disables metadata shortcuts while transitioning", () => {
		expect(
			isDetailMetadataActive({
				inert: true,
				mobilePanels: false,
				panel: "metadata",
			}),
		).toBe(false);
		expect(
			isDetailMetadataActive({
				inert: true,
				mobilePanels: true,
				panel: "metadata",
			}),
		).toBe(false);
	});
});

describe("getDetailTwoPaneMinWidth", () => {
	it("falls back to 800px (50rem * 16px) when no DOM environment is available", () => {
		expect(getDetailTwoPaneMinWidth(null)).toBe(800);
	});

	it("scales the 50rem threshold with the root computed font size", () => {
		expect(resolveDetailTwoPaneMinWidth("20px")).toBe(1000);
		expect(resolveDetailTwoPaneMinWidth("12px")).toBe(600);
	});

	it("falls back to 16px root size for invalid computed font sizes", () => {
		expect(resolveDetailTwoPaneMinWidth("invalid")).toBe(800);
		expect(resolveDetailTwoPaneMinWidth("0px")).toBe(800);
		expect(resolveDetailTwoPaneMinWidth(null)).toBe(800);
	});
});

describe("MediaDetailOwnedSidebar context propagation", () => {
	it("propagates MediaDetailMetadataActiveContext updates to the sidebar subtree", () => {
		let readActive: Accessor<boolean> | undefined;
		let setPanel: ((panel: DetailPanel) => void) | undefined;

		function SidebarConsumer() {
			readActive = useContext(MediaDetailMetadataActiveContext);
			return null;
		}

		function ProviderHarness() {
			const [panel, updatePanel] = createSignal<DetailPanel>("metadata");
			setPanel = updatePanel;
			const isActive = () =>
				isDetailMetadataActive({
					inert: false,
					mobilePanels: true,
					panel: panel(),
				});
			return createComponent(MediaDetailMetadataActiveContext, {
				value: isActive,
				get children() {
					return createComponent(MediaDetailOwnedSidebar, {
						get sidebar() {
							return createComponent(SidebarConsumer, {});
						},
						children: (sidebar) =>
							createComponent(Show, {
								when: true,
								children: () => sidebar(),
							}),
					});
				},
			});
		}

		const dispose = createRoot((disposeRoot) => {
			const tree = children(() => createComponent(ProviderHarness, {}));
			tree();
			return disposeRoot;
		});
		try {
			flush();
			expect(readActive?.()).toBe(true);

			setPanel?.("related");
			flush();
			expect(readActive?.()).toBe(false);

			setPanel?.("metadata");
			flush();
			expect(readActive?.()).toBe(true);
		} finally {
			dispose();
		}
	});
});
