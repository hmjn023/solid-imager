import { t } from "@solid-imager/i18n";
import {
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../primitives/tabs";
import {
	ArrowLeft,
	ChevronLeft,
	ChevronRight,
	FileText,
} from "../workspace/icons";

const MEDIA_DETAIL_METADATA_ID = "media-detail-metadata";
// Keep both panels swipeable without reserving vertical space for the inactive one.
const DETAIL_PANEL_CLASS =
	"mt-0 w-full min-w-0 shrink-0 snap-start not-data-[selected]:overflow-clip not-data-[selected]:contain-size";
const MediaDetailNavigationContext = createContext<(() => void) | null>(null);
export const MediaDetailStatusContext = createContext<
	(() => JSX.Element) | null
>(null);
type DetailPanel = "metadata" | "related";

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
	const [isDesktop, setIsDesktop] = createSignal(true);
	const [panel, setPanel] = createSignal<DetailPanel>("metadata");
	const mobilePanels = () =>
		props.switchDetailsOnMobile && !isDesktop() && Boolean(related());
	let panelScroller: HTMLDivElement | undefined;
	let metadata: HTMLElement | undefined;
	let swipeStart: { x: number; y: number } | undefined;

	onSettled(() => {
		const media = window.matchMedia("(min-width: 1024px)");
		const update = () => {
			setPanel("metadata");
			setIsDesktop(media.matches);
		};
		update();
		media.addEventListener("change", update);
		return () => media.removeEventListener("change", update);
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
			class="min-w-0 scroll-mt-14 border-border border-t outline-none lg:min-h-0 lg:border-t-0 lg:border-l"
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
			<div inert={props.inert} class="flex min-h-0 flex-1 flex-col">
				{props.header}
				{props.tabs}
				<div
					class="min-h-0 flex-1 overflow-y-auto overscroll-contain @container-size lg:grid lg:grid-cols-detail-sidebar lg:overflow-hidden scrollbar-stable"
					data-media-scroll={isDesktop() ? undefined : "detail"}
				>
					<div
						class="min-w-0 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:@container-size scrollbar-stable"
						data-media-scroll={isDesktop() ? "detail" : undefined}
					>
						<div class="lg:h-full">{props.viewer}</div>
						<Show
							when={mobilePanels()}
							fallback={
								<Show when={related()}>
									<div class="empty:hidden lg:min-h-scrollport">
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
											event.touches.length === 1 ? event.touches[0] : undefined;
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
					<h1
						class="truncate font-semibold text-sm text-foreground"
						title={props.title}
					>
						{props.title}
					</h1>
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
							variant="ghost"
						>
							<ChevronRight aria-hidden="true" size={16} />
						</Button>
					</div>
				</Show>
				<Show when={props.showMetadataLink}>
					<Button
						aria-controls={MEDIA_DETAIL_METADATA_ID}
						class="size-11 shrink-0 gap-1 p-0 sm:w-auto sm:px-2.5 lg:hidden"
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
	return (
		<aside
			aria-label={props.label}
			class="min-w-0 divide-y divide-border bg-surface-subtle px-4 pb-6 text-foreground lg:h-full lg:overflow-y-auto lg:overscroll-contain [&>div]:py-4 scrollbar-stable"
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
