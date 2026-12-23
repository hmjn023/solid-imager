import { cn } from "../utils/cn";
import { t } from "@solid-imager/i18n";
import {
	createVirtualizer,
	createWindowVirtualizer,
	type Range,
	type Virtualizer,
} from "../utils/virtualizer";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	onCleanup,
	onSettled,
	Show,
	untrack,
} from "solid-js";
import type { JSX } from "@solidjs/web";
import { observePageBoundary } from "../hooks/observe-page-boundary";
import type { MediaGridImageLoadPolicy } from "./media-grid-item";
import {
	createScrollThumbnailQueue,
	isFastThumbnailScroll,
} from "./scroll-thumbnail-queue";
import { MediaGridLinkScope } from "./media-grid-item-link";
import {
	getMediaGridClassName,
	getMediaGridColumnCount,
	getMediaGridGapPx,
	getRootFontSizePx,
	type MediaGridDensity,
} from "../primitives/skeleton";
import {
	getCollectionNavigationIndex,
	isCollectionNavigationKey,
} from "../workspace/collection-navigation";

const VIRTUALIZATION_THRESHOLD = 100;
const WINDOW_VIRTUAL_ROWS_OVERSCAN = 4;
const ELEMENT_PREFETCH_ROWS = 2;
const ELEMENT_RETAIN_ROWS = 1;
const THUMBNAIL_SCROLL_IDLE_MS = 48;
// Start the next page before the user reaches the last prefetched rows. The
// request itself is independent of image loading, so this does not increase
// the number of mounted grid items.
const LOAD_MORE_ROWS_AHEAD = 12;
const INITIAL_PRIORITY_ROWS = 2;
const INITIAL_GRID_ITEMS = 36;
const FOCUS_RESTORE_FRAME_LIMIT = 6;

export const HIGH_PRIORITY_THUMBNAILS = 2;

type ScrollDirection = "backward" | "forward" | null;

function extractDirectionalRows(
	range: Range,
	direction: ScrollDirection,
): number[] {
	const rowsBefore =
		direction === "backward" ? ELEMENT_PREFETCH_ROWS : ELEMENT_RETAIN_ROWS;
	const rowsAfter =
		direction === "backward" ? ELEMENT_RETAIN_ROWS : ELEMENT_PREFETCH_ROWS;
	const start = Math.max(range.startIndex - rowsBefore, 0);
	const end = Math.min(range.endIndex + rowsAfter, range.count - 1);

	return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

export type MediaGridAnchor<Id> = { id: Id; offset: number };

export type MediaGridHandle<Id> = {
	getAnchor: () => MediaGridAnchor<Id> | undefined;
	restoreAnchor: (anchor: MediaGridAnchor<Id>) => Promise<boolean>;
	focusItem: (id: Id) => Promise<boolean>;
};

type TileGridProps<T extends { id: string | number }> = {
	items: readonly T[];
	density?: MediaGridDensity;
	itemAspectRatio?: number;
	scrollMode?: "element" | "window";
	enableVirtualization?: boolean;
	delegateTileLinks?: boolean;
	eagerCount?: number;
	hasThumbnail?: (item: T) => boolean;
	ariaLabel?: string;
	onNavigate?: (item: T) => void;
	onDelete?: (id: T["id"]) => void;
	onReady?: (handle: MediaGridHandle<T["id"]> | undefined) => void;
	onNearEnd?: () => void;
	loadMoreTarget?: () => HTMLElement | undefined;
	renderItem: (
		item: T,
		imageLoadPolicy?: MediaGridImageLoadPolicy,
		priority?: boolean,
	) => JSX.Element;
};

/** Responsive collection grid. Long collections render only the visible and prefetched rows. */
export function MediaTileGrid<T extends { id: string | number }>(
	props: TileGridProps<T>,
) {
	const [windowWidth, setWindowWidth] = createSignal(0);
	const [mediaGridWidth, setMediaGridWidth] = createSignal(0);
	const [rootFontSizePx, setRootFontSizePx] = createSignal(16);
	const [scrollElement, setScrollElement] = createSignal<HTMLElement | null>(
		null,
	);
	const [scrollMargin, setScrollMargin] = createSignal(0);
	const thumbnailQueue = createScrollThumbnailQueue();
	let thumbnailFrame: number | undefined;
	let fastThumbnailScroll = false;
	const [elementLoadState, setElementLoadState] = createSignal<{
		endIndex: number;
		startIndex: number;
	} | null>(null);
	let mediaGridRef: HTMLElement | undefined;
	let mediaGridResizeObserver: ResizeObserver | undefined;
	let metricsFrameId: number | undefined;
	let focusRequest = 0;
	let disposed = false;

	const density = () => props.density ?? "default";
	const gridGapPx = () => getMediaGridGapPx(density(), rootFontSizePx());
	const gridClassName = () => getMediaGridClassName(density());

	const columnCount = createMemo(() => {
		const width = mediaGridWidth() || windowWidth();
		return getMediaGridColumnCount(width, density(), rootFontSizePx());
	});

	const mediaItemWidth = createMemo(() => {
		const width = mediaGridWidth();
		const columns = columnCount();
		if (!(width > 0 && columns > 0)) return 0;
		return Math.max((width - gridGapPx() * (columns - 1)) / columns, 0);
	});

	const mediaItemHeight = createMemo(() => {
		const width = mediaItemWidth();
		if (width <= 0) return 0;
		return width / (props.itemAspectRatio ?? 3 / 4);
	});

	const rowCount = createMemo(() => {
		const columns = columnCount();
		return columns > 0 ? Math.ceil(props.items.length / columns) : 0;
	});
	const getRowMedia = (rowIndex: number) => {
		const columns = columnCount();
		if (columns <= 0) return [];
		const results = props.items;
		return results.slice(rowIndex * columns, (rowIndex + 1) * columns);
	};

	const windowRowVirtualizer = createWindowVirtualizer<HTMLDivElement>({
		get count() {
			return rowCount();
		},
		get enabled() {
			return (
				props.scrollMode !== "element" && Boolean(props.enableVirtualization)
			);
		},
		get estimateSize() {
			const height = mediaItemHeight() || 320;
			return () => height;
		},
		get gap() {
			return gridGapPx();
		},
		getItemKey: (index) => index,
		overscan: WINDOW_VIRTUAL_ROWS_OVERSCAN,
		get scrollMargin() {
			return scrollMargin();
		},
	});

	const scheduleThumbnails = () => {
		if (thumbnailFrame !== undefined) return;
		thumbnailFrame = requestAnimationFrame(() => {
			thumbnailFrame = undefined;
			const virtualizer = elementRowVirtualizer;
			if (!virtualizer?.range) return;
			const motion = virtualizer.isScrolling
				? fastThumbnailScroll
					? "fast"
					: "slow"
				: "idle";
			thumbnailQueue.update(
				virtualizer.range,
				motion,
				virtualizer.scrollDirection,
			);
		});
	};

	let elementRowVirtualizer:
		| Virtualizer<HTMLElement, HTMLDivElement>
		| undefined;
	elementRowVirtualizer = createVirtualizer<HTMLElement, HTMLDivElement>({
		get count() {
			return rowCount();
		},
		get enabled() {
			return (
				props.scrollMode === "element" &&
				Boolean(props.enableVirtualization) &&
				scrollElement() !== null
			);
		},
		getScrollElement: () => scrollElement(),
		initialOffset: () => untrack(scrollElement)?.scrollTop ?? 0,
		get estimateSize() {
			const height = mediaItemHeight() || 320;
			return () => height;
		},
		get gap() {
			return gridGapPx();
		},
		getItemKey: (index) => index,
		overscan: 0,
		isScrollingResetDelay: THUMBNAIL_SCROLL_IDLE_MS,
		onChange: (instance) => {
			const range = instance.range;
			if (range) scheduleThumbnails();
			const nextState = range
				? {
						endIndex: range.endIndex,
						startIndex: range.startIndex,
					}
				: null;
			setElementLoadState((previous) => {
				if (
					previous?.endIndex === nextState?.endIndex &&
					previous?.startIndex === nextState?.startIndex
				) {
					return previous;
				}
				return nextState;
			});
		},
		rangeExtractor: (range) =>
			extractDirectionalRows(
				range,
				elementRowVirtualizer?.scrollDirection ?? null,
			),
		get scrollMargin() {
			return scrollMargin();
		},
	});
	const mediaRowVirtualizer = () =>
		props.scrollMode === "element"
			? (elementRowVirtualizer ?? windowRowVirtualizer)
			: windowRowVirtualizer;
	const measuredVirtualRows = () => mediaRowVirtualizer().getVirtualItems();

	// Reserve the full extent as soon as the grid is measurable. If the layout
	// waits for virtual rows, crossing the threshold can collapse the scroller
	// to the skeleton height before its observer publishes the first range.
	const shouldVirtualize = createMemo(
		() =>
			props.enableVirtualization &&
			props.items.length > VIRTUALIZATION_THRESHOLD &&
			mediaItemWidth() > 0,
	);
	// Hydrate the first screen in place, then append off-screen tiles. Avoid
	// replacing the first page with virtual rows during hydration.
	const [firstFrame, setFirstFrame] = createSignal(false);
	const virtualizationPending = createMemo(
		() =>
			props.enableVirtualization &&
			props.items.length > INITIAL_GRID_ITEMS &&
			(!firstFrame() ||
				(props.items.length > VIRTUALIZATION_THRESHOLD && !shouldVirtualize())),
	);
	const rowStride = () => mediaItemHeight() + gridGapPx();
	const totalVirtualHeight = () => rowCount() * rowStride() - gridGapPx();

	// While the virtualizer attaches to a new scroll container, display the
	// estimated viewport at its real scroll position instead of blanking it.
	const [firstRow, setFirstRow] = createSignal(0);
	const [viewportHeight, setViewportHeight] = createSignal(0);
	createEffect(
		() => ({
			needsEstimate: shouldVirtualize() && measuredVirtualRows().length === 0,
			element: props.scrollMode === "element" ? scrollElement() : null,
			margin: scrollMargin(),
			stride: rowStride(),
		}),
		({ needsEstimate, element, margin, stride }) => {
			if (!needsEstimate) return;
			const target = element ?? window;
			const updateRange = () => {
				const offset = (element?.scrollTop ?? window.scrollY) - margin;
				setFirstRow(Math.max(0, Math.floor(offset / stride)));
				setViewportHeight(element?.clientHeight ?? window.innerHeight);
			};
			updateRange();
			target.addEventListener("scroll", updateRange, { passive: true });
			return () => target.removeEventListener("scroll", updateRange);
		},
	);
	const visibleRows = createMemo(() => {
		const measured = measuredVirtualRows();
		if (measured.length || !shouldVirtualize()) return measured;
		const start = Math.max(
			0,
			Math.min(firstRow(), rowCount() - 1) - ELEMENT_RETAIN_ROWS,
		);
		const end = Math.min(
			rowCount(),
			firstRow() +
				Math.ceil(viewportHeight() / rowStride()) +
				ELEMENT_PREFETCH_ROWS +
				1,
		);
		return Array.from({ length: Math.max(0, end - start) }, (_, i) => ({
			index: start + i,
			size: mediaItemHeight(),
			start: scrollMargin() + (start + i) * rowStride(),
		}));
	});
	const initialPriorityMediaCount = createMemo(() =>
		Math.max(columnCount() * INITIAL_PRIORITY_ROWS, 1),
	);
	const createElementImageLoadPolicy = (
		rowIndex: number,
		column: number,
	): MediaGridImageLoadPolicy => {
		const virtualizer = elementRowVirtualizer;
		const range = virtualizer?.range;
		const [enabled, setEnabled] = createSignal(
			!virtualizer?.isScrolling &&
				(!range ||
					(rowIndex >= range.startIndex && rowIndex <= range.endIndex)),
		);
		const item = thumbnailQueue.register(
			rowIndex,
			column,
			untrack(enabled),
			setEnabled,
		);
		onCleanup(item.remove);
		scheduleThumbnails();
		return {
			get enabled() {
				return enabled();
			},
			get fetchpriority() {
				const state = elementLoadState();
				return rowIndex === (state?.startIndex ?? 0) &&
					column < HIGH_PRIORITY_THUMBNAILS
					? "high"
					: undefined;
			},
			onSettled: () => {
				item.settle();
				scheduleThumbnails();
			},
			loading: "eager",
			cancelOnUnmount: true,
		};
	};

	const resolveScrollElement = () => {
		if (props.scrollMode !== "element") return null;
		let candidate = mediaGridRef?.closest("[data-media-scroll]") ?? null;
		let fallback: HTMLElement | null = null;
		while (candidate instanceof HTMLElement) {
			if (!fallback) fallback = candidate;
			if (/(auto|scroll|overlay)/.test(getComputedStyle(candidate).overflowY)) {
				return candidate;
			}
			candidate =
				candidate.parentElement?.closest("[data-media-scroll]") ?? null;
		}
		return fallback;
	};

	const updateMediaGridMetrics = () => {
		if (!mediaGridRef) return;
		setRootFontSizePx(getRootFontSizePx());
		const gridRect = mediaGridRef.getBoundingClientRect();
		setMediaGridWidth(gridRect.width);
		const resolvedScrollElement = resolveScrollElement();
		if (resolvedScrollElement !== untrack(scrollElement)) {
			setScrollElement(resolvedScrollElement);
		}
		const scroller = resolvedScrollElement;
		setScrollMargin(
			props.scrollMode === "element" && scroller
				? gridRect.top -
						scroller.getBoundingClientRect().top +
						scroller.scrollTop
				: gridRect.top + window.scrollY,
		);
	};
	const scheduleMediaGridMetrics = () => {
		if (metricsFrameId !== undefined) return;
		metricsFrameId = requestAnimationFrame(() => {
			metricsFrameId = undefined;
			updateMediaGridMetrics();
		});
	};

	onSettled(() => {
		const initialFrame = requestAnimationFrame(() => setFirstFrame(true));
		setWindowWidth(window.innerWidth);
		// Coalesce the initial layout read with the frame requested by the ref.
		// Reading computed styles during hydration forces layout for every tile.
		scheduleMediaGridMetrics();

		const handleResize = () => {
			setWindowWidth(window.innerWidth);
			scheduleMediaGridMetrics();
		};
		window.addEventListener("resize", handleResize);

		const resizeObserver = new ResizeObserver(([entry]) => {
			if (entry && entry.contentRect.width !== untrack(mediaGridWidth)) {
				scheduleMediaGridMetrics();
			}
		});
		mediaGridResizeObserver = resizeObserver;
		if (mediaGridRef) {
			resizeObserver.observe(mediaGridRef);
		}

		return () => {
			cancelAnimationFrame(initialFrame);
			window.removeEventListener("resize", handleResize);
			if (metricsFrameId !== undefined) {
				cancelAnimationFrame(metricsFrameId);
				metricsFrameId = undefined;
			}
			resizeObserver.disconnect();
			if (mediaGridResizeObserver === resizeObserver) {
				mediaGridResizeObserver = undefined;
			}
		};
	});

	createEffect(scrollElement, (element) => {
		if (!element) return;
		let offset = element.scrollTop;
		let sampledAt = performance.now();
		fastThumbnailScroll = false;
		const sample = () => {
			const nextOffset = element.scrollTop;
			if (nextOffset === offset) return;
			const now = performance.now();
			fastThumbnailScroll = isFastThumbnailScroll(
				Math.abs(nextOffset - offset),
				now - sampledAt,
			);
			offset = nextOffset;
			sampledAt = now;
			scheduleThumbnails();
		};
		element.addEventListener("scroll", sample, { passive: true });
		return () => element.removeEventListener("scroll", sample);
	});

	// Fixed row sizes only need a manual refresh when the estimate or density changes.
	createEffect(
		() => [mediaItemHeight(), density()] as const,
		() => mediaRowVirtualizer().measure(),
		{ defer: true },
	);

	// A virtualization-enabled library can receive a short page. Observe its
	// footer until row virtualization takes over; ordinary grids have their
	// existing page-hook observer and external viewers provide their own boundaries.
	observePageBoundary({
		target: () => props.loadMoreTarget?.(),
		root: () => scrollElement() ?? undefined,
		enabled: () =>
			Boolean(
				props.enableVirtualization &&
				mediaItemWidth() > 0 &&
				!shouldVirtualize() &&
				!virtualizationPending() &&
				props.onNearEnd,
			),
		rootMargin: "0px 0px 480px",
		load: () => props.onNearEnd?.(),
	});

	// The visible range and the network request are independent of thumbnail prefetch.
	createEffect(
		() => ({
			onNearEnd: shouldVirtualize() ? props.onNearEnd : undefined,
			rows: rowCount(),
			elementMode: props.scrollMode === "element",
			element: scrollElement(),
		}),
		({ onNearEnd, rows, elementMode, element }) => {
			if (!onNearEnd) return;
			const handleScroll = () => {
				const last = visibleRows().at(-1);
				if (last && last.index >= rows - LOAD_MORE_ROWS_AHEAD) onNearEnd();
			};
			const frameId = requestAnimationFrame(handleScroll);
			const target = elementMode ? element : window;
			target?.addEventListener("scroll", handleScroll, { passive: true });
			return () => {
				cancelAnimationFrame(frameId);
				target?.removeEventListener("scroll", handleScroll);
			};
		},
	);

	const tileElement = (id: T["id"]) =>
		mediaGridRef?.querySelector<HTMLElement>(
			`[data-media-id="${CSS.escape(String(id))}"]`,
		);

	const rowOffset = (index: number) =>
		Math.floor(index / columnCount()) * rowStride();

	function getAnchor(): MediaGridAnchor<T["id"]> | undefined {
		const area = scrollElement();
		if (!area || !mediaGridRef || !mediaItemHeight() || !props.items.length)
			return;
		// Read the current top: search notices and a previous-page control can
		// change the grid's offset without resizing the grid itself.
		const gridTop =
			mediaGridRef.getBoundingClientRect().top -
			area.getBoundingClientRect().top;
		let row = Math.max(0, Math.floor(-gridTop / rowStride()));
		if (-gridTop - row * rowStride() >= mediaItemHeight()) row++;
		const index = Math.min(row, rowCount() - 1) * columnCount();
		return { id: props.items[index].id, offset: gridTop + rowOffset(index) };
	}

	// Browser layout or a virtual range can still be pending the first frame after
	// mounting. Resolve to false on removal, so a superseded route cannot steal focus.
	const nextPaint = () =>
		new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
	async function restoreAnchor(anchor: MediaGridAnchor<T["id"]>) {
		for (
			let attempt = 0;
			attempt <= FOCUS_RESTORE_FRAME_LIMIT && !disposed;
			attempt++
		) {
			const index = props.items.findIndex((item) => item.id === anchor.id);
			if (index < 0) return false;
			updateMediaGridMetrics();
			const area = scrollElement();
			if (area && mediaItemHeight() > 0 && !virtualizationPending()) {
				const viewportTop = area.getBoundingClientRect().top;
				const tile = tileElement(anchor.id);
				const target = tile
					? area.scrollTop + tile.getBoundingClientRect().top - viewportTop
					: scrollMargin() + rowOffset(index);
				area.scrollTop = target - anchor.offset;
				area.dispatchEvent(new Event("scroll"));
				return true;
			}
			await nextPaint();
		}
		return false;
	}

	async function focusItem(id: T["id"]) {
		const request = ++focusRequest;
		let settledRow: number | undefined;
		for (
			let attempt = 0;
			attempt <= FOCUS_RESTORE_FRAME_LIMIT &&
			!disposed &&
			request === focusRequest;
			attempt++
		) {
			const index = props.items.findIndex((item) => item.id === id);
			if (index < 0) return false;
			const tile = tileElement(id);
			if (tile) {
				const viewport = scrollElement()?.getBoundingClientRect();
				const rect = tile.getBoundingClientRect();
				if (
					rect.top < (viewport?.top ?? 0) ||
					rect.bottom > (viewport?.bottom ?? window.innerHeight)
				) {
					tile.scrollIntoView({ block: "nearest", inline: "nearest" });
				}
				tile.focus({ preventScroll: true });
				return true;
			}
			if (shouldVirtualize()) {
				if (measuredVirtualRows().length) {
					const row = Math.floor(index / columnCount());
					// Scroll once per target. Solid may mount the tile after the
					// virtualizer settles, so allow paints without restarting it.
					if (row !== settledRow) {
						const reached = await new Promise<boolean>((onSettled) => {
							mediaRowVirtualizer().scrollToIndex(row, {
								align: "auto",
								onSettled,
							});
						});
						if (!reached || disposed || request !== focusRequest) return false;
						settledRow = row;
					}
				} else {
					const target =
						props.scrollMode === "element" ? scrollElement() : window;
					target?.scrollTo({ top: scrollMargin() + rowOffset(index) });
					target?.dispatchEvent(new Event("scroll"));
				}
			}
			await nextPaint();
		}
		return false;
	}

	onSettled(() => {
		props.onReady?.({ getAnchor, restoreAnchor, focusItem });
	});
	onCleanup(() => {
		disposed = true;
		if (thumbnailFrame !== undefined) cancelAnimationFrame(thumbnailFrame);
		props.onReady?.(undefined);
	});

	const navigate: JSX.EventHandler<HTMLElement, KeyboardEvent> = (event) => {
		if (
			event.defaultPrevented ||
			event.isComposing ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey
		)
			return;
		if (
			!(event.target instanceof HTMLElement) ||
			!event.target.matches("[data-media-id]")
		)
			return;
		const focusedId = event.target.dataset.mediaId;
		const current = props.items.findIndex(
			(item) => String(item.id) === focusedId,
		);
		if (current < 0) return;
		if (event.key === "Delete" && !event.shiftKey && props.onDelete) {
			event.preventDefault();
			if (!event.repeat) props.onDelete(props.items[current].id);
			return;
		}
		if (!isCollectionNavigationKey(event.key)) return;
		const viewportHeight = scrollElement()?.clientHeight ?? window.innerHeight;
		const next = getCollectionNavigationIndex({
			columnCount: columnCount(),
			currentIndex: current,
			itemCount: props.items.length,
			key: event.key,
			pageRowCount: Math.floor(viewportHeight / rowStride()),
		});
		if (next === null) return;
		event.preventDefault();
		props.onNavigate?.(props.items[next]);
		void focusItem(props.items[next].id);
	};

	const grid = () => (
		// oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Delegated navigation for the focused tile links/buttons.
		<section
			class={cn("@container relative min-w-0 w-full", {
				"virtualized-media-grid": shouldVirtualize(),
			})}
			aria-label={props.ariaLabel ?? t("mediaTileGrid.mediaGrid")}
			data-media-grid
			onKeyDown={navigate}
			ref={(element) => {
				mediaGridRef = element;
				mediaGridResizeObserver?.observe(element);
				scheduleMediaGridMetrics();
			}}
			style={{
				"--media-grid-height": shouldVirtualize()
					? `${totalVirtualHeight()}px`
					: undefined,
			}}
		>
			<Show
				when={shouldVirtualize()}
				fallback={
					<div class={gridClassName()}>
						<For
							each={
								virtualizationPending()
									? props.items.slice(0, INITIAL_GRID_ITEMS)
									: props.items
							}
						>
							{(item, index) =>
								untrack(() => {
									const eager = () =>
										index() < (props.eagerCount ?? initialPriorityMediaCount());
									const policy: MediaGridImageLoadPolicy | undefined =
										props.scrollMode === "element"
											? {
													enabled: true,
													get fetchpriority() {
														return index() < HIGH_PRIORITY_THUMBNAILS
															? "high"
															: undefined;
													},
													get loading() {
														return eager() ? "eager" : "lazy";
													},
												}
											: undefined;
									return props.renderItem(
										item,
										policy,
										policy ? eager() : undefined,
									);
								})
							}
						</For>
					</div>
				}
			>
				<For each={visibleRows()} keyed={(row) => row.index}>
					{(row) => {
						const rowIndex = untrack(row).index;
						return (
							<div
								class={`absolute top-0 left-0 w-full ${gridClassName()} virtualized-media-row`}
								style={{
									"--media-grid-columns": columnCount(),
									"--media-grid-row-height": `${row().size}px`,
									"--media-grid-row-offset": `${row().start - scrollMargin()}px`,
								}}
							>
								<For each={getRowMedia(rowIndex)}>
									{(item, index) =>
										untrack(() =>
											props.renderItem(
												item,
												props.scrollMode === "element" &&
													(props.hasThumbnail?.(item) ?? true)
													? createElementImageLoadPolicy(rowIndex, index())
													: undefined,
												props.scrollMode === "element" &&
													rowIndex < INITIAL_PRIORITY_ROWS,
											),
										)
									}
								</For>
							</div>
						);
					}}
				</For>
			</Show>
		</section>
	);
	return props.delegateTileLinks ? (
		<MediaGridLinkScope isScrolling={() => mediaRowVirtualizer().isScrolling}>
			{grid()}
		</MediaGridLinkScope>
	) : (
		grid()
	);
}
