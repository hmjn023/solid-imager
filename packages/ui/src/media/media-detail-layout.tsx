import {
	createMediaQuery,
	makeMediaQueryListener,
} from "@solid-primitives/media";
import { makeResizeObserver } from "@solid-primitives/resize-observer";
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
import {
	Dialog,
	DialogContent,
	DialogTitle,
	DialogTrigger,
} from "../primitives/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../primitives/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "../primitives/tooltip";
import { useShortcutPreferences } from "../shortcuts/preferences-provider";
import { cn } from "../utils/cn";
import {
	ArrowLeft,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	FileText,
} from "../workspace/icons";
import {
	DETAIL_TWO_PANE_MIN_REM,
	type DetailPanel,
	type DetailShortcutPreferences,
	getDetailTwoPaneMinWidth,
	isDetailMetadataActive,
	MediaDetailMetadataActiveContext,
	MediaDetailOwnedSidebar,
	shouldIgnoreDetailShortcut,
} from "./media-detail-helpers";

export {
	getDetailTwoPaneMinWidth,
	isDetailMetadataActive,
	MediaDetailMetadataActiveContext,
	shouldIgnoreDetailShortcut,
};

const MEDIA_DETAIL_METADATA_ID = "media-detail-metadata";
// Both panels stay mounted. An exiting panel must leave the scroll layout
// immediately, or removing it later shifts the newly restored scroll position.
const DETAIL_PANEL_CLASS = "mt-0 w-full min-w-0 data-[ending-style]:hidden";
const MediaDetailNavigationContext = createContext<(() => void) | null>(null);
const MediaDetailTwoPaneContext = createContext<Accessor<boolean>>(() => false);
export const MediaDetailPlaceholderContext = createContext<Accessor<boolean>>(
	() => false,
);
export const MediaDetailStatusContext = createContext<
	(() => JSX.Element) | null
>(null);

/** Captures shortcut preferences during component setup for use in keydown handlers. */
export function useDetailShortcutPreferences(): DetailShortcutPreferences {
	return useShortcutPreferences();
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
	const [isTwoPane, setIsTwoPane] = createSignal(true);
	const [panel, setPanel] = createSignal<DetailPanel>("metadata");
	const mobilePanels = () =>
		Boolean(props.switchDetailsOnMobile && !isTwoPane() && related());
	const isMetadataActive = () =>
		isDetailMetadataActive({
			inert: props.inert,
			mobilePanels: mobilePanels(),
			panel: panel(),
		});
	let containerRef: HTMLDivElement | undefined;
	let panelContainer: HTMLDivElement | undefined;
	let swipeStart: { x: number; y: number } | undefined;
	let metadata: HTMLElement | undefined;

	const updateWidth = (width: number) => {
		const next = width >= getDetailTwoPaneMinWidth();
		if (next !== isTwoPane()) {
			setPanel("metadata");
			setIsTwoPane(next);
		}
	};
	const observer =
		typeof ResizeObserver === "undefined"
			? undefined
			: makeResizeObserver((entries) => {
					const entry = entries[0];
					if (entry) updateWidth(entry.contentRect.width);
				});
	if (!observer) {
		makeMediaQueryListener(
			`(min-width: ${DETAIL_TWO_PANE_MIN_REM}rem)`,
			(event) => {
				setPanel("metadata");
				setIsTwoPane(event.matches);
			},
		);
	}
	onSettled(() => {
		if (!containerRef) return;
		updateWidth(containerRef.getBoundingClientRect().width);
		observer?.observe(containerRef);
	});
	const selectPanel = (value: string) => {
		setPanel(value === "related" ? "related" : "metadata");
	};

	const showMetadata = () => {
		if (mobilePanels()) selectPanel("metadata");
		requestAnimationFrame(() => {
			const section =
				panelContainer?.querySelector<HTMLElement>(
					`#${MEDIA_DETAIL_METADATA_ID}`,
				) ?? metadata;
			section?.focus({ preventScroll: true });
			section?.scrollIntoView({ block: "start", inline: "nearest" });
		});
	};

	const renderMetadata = (sidebar: Accessor<JSX.Element>, mobile = false) => (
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
				<MediaDetailMetadataActiveContext value={isMetadataActive}>
					<MediaDetailOwnedSidebar sidebar={props.sidebar}>
						{(sidebar) => (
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
													class="min-w-0"
													data-media-detail-panels
													onTouchStart={(event) => {
														const touch =
															event.touches.length === 1
																? event.touches[0]
																: undefined;
														swipeStart =
															touch &&
															!(
																event.target instanceof Element &&
																event.target.closest(
																	"input,textarea,select,[contenteditable=true],[role=slider]",
																)
															)
																? { x: touch.clientX, y: touch.clientY }
																: undefined;
													}}
													onTouchCancel={() => {
														swipeStart = undefined;
													}}
													onTouchEnd={(event) => {
														const start = swipeStart;
														swipeStart = undefined;
														const touch = event.changedTouches[0];
														if (!start || !touch || event.touches.length)
															return;
														const dx = touch.clientX - start.x;
														const dy = touch.clientY - start.y;
														if (Math.abs(dx) > Math.max(64, Math.abs(dy)))
															selectPanel(dx < 0 ? "related" : "metadata");
													}}
													ref={(element) => {
														panelContainer = element;
													}}
												>
													<TabsContent
														class={DETAIL_PANEL_CLASS}
														forceMount
														value="metadata"
													>
														{renderMetadata(sidebar, true)}
													</TabsContent>
													<TabsContent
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
									<Show when={!mobilePanels()}>{renderMetadata(sidebar)}</Show>
								</div>
							</div>
						)}
					</MediaDetailOwnedSidebar>
				</MediaDetailMetadataActiveContext>
			</MediaDetailTwoPaneContext>
		</MediaDetailNavigationContext>
	);
}

function FileNameDialog(props: { title: string; sourceName?: string }) {
	return (
		<Dialog>
			<h1 aria-label={props.title}>
				<DialogTrigger
					aria-label={t("mediaDetailLayout.showFileName", {
						name: props.title,
					})}
					class="flex min-h-11 w-full items-center gap-1 rounded-md text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
				>
					<span class="min-w-0">
						<span
							data-file-name=""
							class="block truncate font-semibold text-sm text-foreground @max-[22rem]/detail:text-xs"
						>
							{props.title}
						</span>
						<Show when={props.sourceName}>
							<span class="block truncate text-label-sm text-muted-foreground">
								{props.sourceName}
							</span>
						</Show>
					</span>
					<ChevronDown
						aria-hidden="true"
						class="shrink-0 text-muted-foreground"
						size={16}
					/>
				</DialogTrigger>
			</h1>
			<DialogContent class="max-w-sm gap-4 p-4 [&>button.absolute]:size-11">
				<DialogTitle class="pr-10">
					{t("mediaDetailLayout.fileName")}
				</DialogTitle>
				<p class="min-h-0 select-text overflow-y-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-sm leading-relaxed wrap-anywhere">
					{props.title}
				</p>
				<ClipboardCopy
					feedback="label"
					class="min-h-11 sm:min-h-11 w-full shrink-0 gap-2 rounded-md bg-primary px-2 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
					label={t("mediaDetailLayout.copyFileName")}
					text={props.title}
				/>
			</DialogContent>
		</Dialog>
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
	const isTwoPane = useContext(MediaDetailTwoPaneContext);
	const touch = createMediaQuery("(pointer: coarse)");
	const showMetadata = useContext(MediaDetailNavigationContext) ?? undefined;
	const contextStatus = useContext(MediaDetailStatusContext) ?? undefined;
	const inlineStatus = () => props.status ?? contextStatus?.();
	return (
		<header class="z-10 shrink-0 border-border border-b bg-card px-2 py-1.5 @max-[22rem]/detail:px-1 sm:px-4 sm:py-2">
			<div class="flex min-w-0 flex-wrap items-center gap-1.5 @max-[22rem]/detail:gap-0.5 sm:gap-2">
				<Button
					aria-label={t("mediaDetailLayout.backToList")}
					class="size-11 shrink-0 p-0 md:size-9 @max-[18rem]/detail:max-w-touch-target"
					onClick={() => props.onBack()}
					size="icon"
					variant="ghost"
				>
					<ArrowLeft aria-hidden="true" size={17} />
				</Button>
				<div class="min-w-0 grow shrink-0 basis-32 @max-[22rem]/detail:basis-28 @max-[18rem]/detail:basis-0">
					<Show
						when={!props.showMetadataLink || (isTwoPane() && !touch())}
						fallback={
							<FileNameDialog
								title={props.title}
								sourceName={props.sourceName}
							/>
						}
					>
						<div class="flex min-w-0 items-center gap-1">
							<Tooltip openDelay={350} placement="bottom-start">
								<TooltipTrigger
									as="h1"
									data-file-name=""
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
								feedback="check"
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
					</Show>
				</div>
				<Show when={inlineStatus()}>
					{(status) => <div class="shrink-0">{status()}</div>}
				</Show>
				<Show when={!props.hideNavigation}>
					<div
						class="flex shrink-0 items-center rounded-md border border-border bg-card p-0.5 @max-[22rem]/detail:px-0"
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
							class="size-11 p-0 md:size-8 @max-[18rem]/detail:max-w-touch-target"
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
							class="size-11 p-0 md:size-8 @max-[18rem]/detail:max-w-touch-target"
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
						class="size-11 shrink-0 gap-1 p-0 @max-[18rem]/detail:max-w-touch-target sm:w-auto sm:px-2.5 @[50rem]/detail:hidden"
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
			<dl class="grid grid-cols-metadata-field gap-x-4 gap-y-2 text-sm">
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
