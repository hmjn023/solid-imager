import { t } from "@solid-imager/i18n";
import {
	type Accessor,
	children,
	createContext,
	createSignal,
	For,
	onSettled,
	type ParentProps,
	Show,
	useContext,
} from "solid-js";
import type { JSX } from "@solidjs/web";
import { Button } from "../primitives/button";
import { ClipboardCopy } from "../primitives/clipboard-copy";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../primitives/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "../primitives/tooltip";
import { cn } from "../utils/cn";
import {
	ArrowLeft,
	ChevronLeft,
	ChevronRight,
	FileText,
} from "../workspace/icons";

const MEDIA_DETAIL_METADATA_ID = "media-detail-metadata";
// Keep in sync with @[50rem]/detail (800px = 50rem at default 16px root font-size).
const DETAIL_TWO_PANE_MIN_WIDTH = 800;
// Keep both panels swipeable without reserving vertical space for the inactive one.
const DETAIL_PANEL_CLASS =
	"mt-0 w-full min-w-0 shrink-0 snap-start not-data-[selected]:overflow-clip not-data-[selected]:contain-size";
const MediaDetailNavigationContext = createContext<(() => void) | null>(null);
const MediaDetailTwoPaneContext = createContext<Accessor<boolean>>(() => false);
export const MediaDetailPlaceholderContext = createContext<Accessor<boolean>>(
	() => false,
);
export const MediaDetailStatusContext = createContext<
	(() => JSX.Element) | null
>(null);
type DetailPanel = "metadata" | "related";

/** Returns true when a single-key detail shortcut should be ignored. */
export function shouldIgnoreDetailShortcut(
	event: KeyboardEvent,
	options?: { allowWhenDialogOpen?: boolean; ignoreButtons?: boolean },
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
	if (document.querySelector("[data-detail-transitioning]")) {
		return true;
	}
	if (
		!options?.allowWhenDialogOpen &&
		document.querySelector('[role="dialog"], [role="alertdialog"]')
	) {
		return true;
	}
	if (event.target instanceof Element) {
		const selector = options?.ignoreButtons
			? "input, textarea, select, button, a, [contenteditable], video, audio, media-controller, [role='textbox'], [role='slider'], [role='spinbutton'], [role='button'], [role='link']"
			: "input, textarea, select, [contenteditable], video, audio, media-controller, [role='textbox'], [role='slider'], [role='spinbutton']";
		if (event.target.closest(selector)) {
			return true;
		}
	}
	return false;
}

/** Formats metadata timestamps, falling back to "—" for missing, invalid, or Unix-epoch (<= 0) values. */
export function formatMetadataDate(
	value: Date | string | number | null | undefined,
	locale?: string,
): string {
	if (value === null || value === undefined || value === "") return "—";
	const date = value instanceof Date ? value : new Date(value);
	const time = date.getTime();
	if (!Number.isFinite(time) || time <= 0) return "—";
	return date.toLocaleString(locale);
}

export function MediaDetailLayout(props: {
	header?: JSX.Element;
	tabs?: JSX.Element;
	inert?: boolean;
	viewer: JSX.Element;
	related?: JSX.Element;
	sidebar: JSX.Element;
	switchDetailsOnMobile?: boolean;
}) {
	const related = children(() => props.related);
	const sidebar = children(() => props.sidebar);
	const [isTwoPane, setIsTwoPane] = createSignal(true);
	const [panel, setPanel] = createSignal<DetailPanel>("metadata");
	const mobilePanels = () =>
		props.switchDetailsOnMobile && !isTwoPane() && Boolean(related());
	let containerRef: HTMLDivElement | undefined;
	let panelScroller: HTMLDivElement | undefined;
	let metadata: HTMLElement | undefined;
	let swipeStart: { x: number; y: number } | undefined;

	onSettled(() => {
		const updateWidth = (width: number) => {
			const next = width >= DETAIL_TWO_PANE_MIN_WIDTH;
			if (next !== isTwoPane()) {
				setPanel("metadata");
				setIsTwoPane(next);
			}
		};
		if (!containerRef) return;
		updateWidth(containerRef.getBoundingClientRect().width);
		if (typeof ResizeObserver === "undefined") {
			const media = window.matchMedia(
				`(min-width: ${DETAIL_TWO_PANE_MIN_WIDTH}px)`,
			);
			const update = () => {
				setPanel("metadata");
				setIsTwoPane(media.matches);
			};
			media.addEventListener("change", update);
			return () => media.removeEventListener("change", update);
		}
		const observer = new ResizeObserver((entries) => {
			const entry = entries[0];
			if (entry) updateWidth(entry.contentRect.width);
		});
		observer.observe(containerRef);
		return () => observer.disconnect();
	});

	const selectPanel = (value: string) => {
		const next = value === "related" ? "related" : "metadata";
		setPanel(next);
		panelScroller?.scrollTo({
			left: next === "related" ? panelScroller.clientWidth : 0,
			behavior: "instant",
		});
	};

	const showMetadata = () => {
		if (mobilePanels()) selectPanel("metadata");
		requestAnimationFrame(() => {
			const section =
				panelScroller?.querySelector<HTMLElement>(
					`#${MEDIA_DETAIL_METADATA_ID}`,
				) ?? metadata;
			section?.focus({ preventScroll: true });
			section?.scrollIntoView({ block: "start", inline: "nearest" });
		});
	};

	const renderMetadata = (mobile = false) => (
		<section
			aria-label={t("mediaDetailLayout.metadata")}
			class="min-w-0 scroll-mt-14 border-border border-t outline-none @[50rem]/detail:min-h-0 @[50rem]/detail:overflow-hidden @[50rem]/detail:border-t-0 @[50rem]/detail:border-l"
			id={MEDIA_DETAIL_METADATA_ID}
			inert={mobile && panel() !== "metadata"}
			ref={(element) => {
				metadata = element;
			}}
			tabindex="-1"
		>
			{sidebar()}
		</section>
	);

	return (
		<MediaDetailNavigationContext value={showMetadata}>
			<MediaDetailTwoPaneContext value={isTwoPane}>
				<div
					class="@container/detail flex min-h-0 flex-1 flex-col"
					data-detail-transitioning={props.inert ? "" : undefined}
					inert={props.inert}
					ref={(element) => {
						containerRef = element;
					}}
				>
					{props.header}
					{props.tabs}
					<div
						class={cn(
							"min-h-0 flex-1 overflow-y-auto overscroll-contain @container-size @[50rem]/detail:grid @[50rem]/detail:grid-cols-detail-sidebar @[50rem]/detail:overflow-hidden",
							!isTwoPane() && "scrollbar-stable",
						)}
						data-media-scroll={isTwoPane() ? undefined : "detail"}
					>
						<div
							class={cn(
								"min-w-0 @[50rem]/detail:min-h-0 @[50rem]/detail:overflow-y-auto @[50rem]/detail:overscroll-contain @[50rem]/detail:@container-size",
								isTwoPane() && "scrollbar-stable",
							)}
							data-media-scroll={isTwoPane() ? "detail" : undefined}
						>
							<div class="@[50rem]/detail:h-full">{props.viewer}</div>
							<Show
								when={mobilePanels()}
								fallback={
									<Show when={related()}>
										<div class="empty:hidden @[50rem]/detail:min-h-scrollport">
											{related()}
										</div>
									</Show>
								}
							>
								<Tabs
									activationMode="manual"
									onChange={selectPanel}
									value={panel()}
									variant="underline"
								>
									<TabsList
										aria-label={t("mediaDetailLayout.detailPanels")}
										class="sticky top-0 z-10 flex w-full gap-0 border-border border-y bg-card"
									>
										<TabsTrigger class="flex-1" value="metadata">
											{t("mediaDetailLayout.metadata")}
										</TabsTrigger>
										<TabsTrigger class="flex-1" value="related">
											{t("relatedMedia.relatedMedia")}
										</TabsTrigger>
									</TabsList>
									<div
										class="flex touch-pan-y touch-pinch-zoom snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain"
										data-media-detail-panels
										onScroll={({ currentTarget }) => {
											const { scrollLeft, clientWidth } = currentTarget;
											if (scrollLeft >= clientWidth - 1) setPanel("related");
											else if (scrollLeft <= 1) setPanel("metadata");
										}}
										onTouchStart={(event) => {
											const touch =
												event.touches.length === 1
													? event.touches[0]
													: undefined;
											swipeStart = touch
												? { x: touch.clientX, y: touch.clientY }
												: undefined;
										}}
										onTouchEnd={(event) => {
											const start = swipeStart;
											swipeStart = undefined;
											const touch = event.changedTouches[0];
											if (!start || !touch) return;
											const horizontal = touch.clientX - start.x;
											const vertical = touch.clientY - start.y;
											if (
												Math.abs(horizontal) > Math.max(64, Math.abs(vertical))
											) {
												selectPanel(horizontal < 0 ? "related" : "metadata");
											}
										}}
										onTouchCancel={() => {
											swipeStart = undefined;
										}}
										ref={(element) => {
											panelScroller = element;
										}}
									>
										<TabsContent
											aria-hidden={panel() !== "metadata"}
											class={DETAIL_PANEL_CLASS}
											forceMount
											value="metadata"
										>
											{renderMetadata(true)}
										</TabsContent>
										<TabsContent
											aria-hidden={panel() !== "related"}
											class={DETAIL_PANEL_CLASS}
											forceMount
											value="related"
										>
											<div inert={panel() !== "related"}>{related()}</div>
										</TabsContent>
									</div>
								</Tabs>
							</Show>
						</div>
						<Show when={!mobilePanels()}>{renderMetadata()}</Show>
					</div>
				</div>
			</MediaDetailTwoPaneContext>
		</MediaDetailNavigationContext>
	);
}

export function MediaDetailToolbar(props: {
	title: string;
	sourceName?: string;
	onBack: () => void;
	onPrevious?: () => void;
	onNext?: () => void;
	previousLabel?: string;
	nextLabel?: string;
	hideNavigation?: boolean;
	showMetadataLink?: boolean;
	status?: JSX.Element;
	actions?: JSX.Element;
}) {
	const showMetadata = useContext(MediaDetailNavigationContext) ?? undefined;
	const contextStatus = useContext(MediaDetailStatusContext) ?? undefined;
	const inlineStatus = () => props.status ?? contextStatus?.();
	return (
		<header class="z-10 shrink-0 border-border border-b bg-card px-2 py-1.5 sm:px-4 sm:py-2">
			<div class="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
				<Button
					aria-label={t("mediaDetailLayout.backToList")}
					class="size-11 shrink-0 p-0 md:size-9"
					onClick={() => props.onBack()}
					size="icon"
					variant="ghost"
				>
					<ArrowLeft aria-hidden="true" size={17} />
				</Button>
				<div class="min-w-0 flex-1">
					<div class="flex min-w-0 items-center gap-1">
						<Tooltip openDelay={350} placement="bottom-start">
							<TooltipTrigger
								as="h1"
								class="min-w-0 truncate font-semibold text-sm text-foreground"
								title={props.title}
							>
								{props.title}
							</TooltipTrigger>
							<TooltipContent class="max-w-md break-all px-2.5 py-1.5 text-xs">
								{props.title}
							</TooltipContent>
						</Tooltip>
						<ClipboardCopy
							compact
							class="shrink-0"
							iconSize={13}
							label={t("mediaDetailLayout.copyFileName")}
							text={props.title}
						/>
					</div>
					<Show when={props.sourceName}>
						{(sourceName) => (
							<p class="truncate text-label-sm text-muted-foreground">
								{sourceName()}
							</p>
						)}
					</Show>
				</div>
				<Show when={inlineStatus()}>
					{(status) => <div class="shrink-0">{status()}</div>}
				</Show>
				<Show when={!props.hideNavigation}>
					<div
						class="flex shrink-0 items-center rounded-md border border-border bg-card p-0.5"
						title={
							props.onPrevious || props.onNext
								? t("mediaDetailLayout.navigateToPreviousOrNextMediaInTheList")
								: t(
										"mediaDetailLayout.previousAndNextAreUnavailableWithoutListContext",
									)
						}
					>
						<Button
							aria-label={
								props.previousLabel ?? t("mediaDetailLayout.previousMedia")
							}
							class="size-11 p-0 md:size-8"
							disabled={!props.onPrevious}
							onClick={() => props.onPrevious?.()}
							size="icon"
							title={
								props.onPrevious
									? t("mediaDetailLayout.previousMediaShortcut")
									: undefined
							}
							variant="ghost"
						>
							<ChevronLeft aria-hidden="true" size={16} />
						</Button>
						<Button
							aria-label={props.nextLabel ?? t("mediaDetailLayout.nextMedia")}
							class="size-11 p-0 md:size-8"
							disabled={!props.onNext}
							onClick={() => props.onNext?.()}
							size="icon"
							title={
								props.onNext
									? t("mediaDetailLayout.nextMediaShortcut")
									: undefined
							}
							variant="ghost"
						>
							<ChevronRight aria-hidden="true" size={16} />
						</Button>
					</div>
				</Show>
				<Show when={props.showMetadataLink}>
					<Button
						aria-controls={MEDIA_DETAIL_METADATA_ID}
						class="size-11 shrink-0 gap-1 p-0 sm:w-auto sm:px-2.5 @[50rem]/detail:hidden"
						onClick={showMetadata}
						size="sm"
						title={t("mediaDetailLayout.editMetadata")}
						variant="outline"
					>
						<FileText aria-hidden="true" size={16} />
						<span class="sr-only sm:not-sr-only">
							{t("mediaDetailLayout.editMetadata")}
						</span>
					</Button>
				</Show>
				<div class="order-last w-full empty:hidden md:order-none md:w-auto">
					{props.actions}
				</div>
			</div>
		</header>
	);
}

export function MediaDetailInspector(props: ParentProps<{ label?: string }>) {
	const isTwoPane = useContext(MediaDetailTwoPaneContext);
	return (
		<aside
			aria-label={props.label}
			class={cn(
				"min-w-0 divide-y divide-border bg-surface-subtle px-4 pb-6 text-foreground @[50rem]/detail:h-full @[50rem]/detail:overflow-y-auto @[50rem]/detail:overscroll-contain [&>div]:py-4",
				isTwoPane() && "scrollbar-stable",
			)}
		>
			{props.children}
		</aside>
	);
}

export function formatBytes(bytes: number, decimals = 2) {
	if (bytes === 0) {
		return "0 Bytes";
	}
	const k = 1024;
	const dm = decimals < 0 ? 0 : decimals;
	const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
	const i = Math.floor(Math.log(bytes) / Math.log(k));
	return `${Number.parseFloat((bytes / k ** i).toFixed(dm))} ${sizes[i]}`;
}

export function MediaFileInformation(props: {
	title: string;
	rows: Array<[label: string, value: JSX.Element]>;
}) {
	return (
		<div class="space-y-2">
			<h2 class="font-semibold text-sm">{props.title}</h2>
			<dl class="grid grid-cols-label-field gap-x-4 gap-y-2 text-sm">
				<For each={props.rows} keyed={false}>
					{(row) => (
						<>
							<dt class="font-medium text-muted-foreground">{row()[0]}</dt>
							<dd class="min-w-0 break-words text-right text-foreground">
								{row()[1]}
							</dd>
						</>
					)}
				</For>
			</dl>
		</div>
	);
}
