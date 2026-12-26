import { createEventListener } from "@solid-primitives/event-listener";
import type { Media } from "@solid-imager/core/media";
import { t } from "@solid-imager/i18n";
import type { Accessor } from "solid-js";
import { createEffect, createMemo, For, Show, untrack } from "solid-js";
import {
	Table,
	TableBody,
	TableCaption,
	TableHead,
	TableHeader,
	TableRow,
} from "../../primitives/table";
import {
	createVirtualizer,
	createWindowVirtualizer,
} from "../../utils/virtualizer";
import { isCollectionScrollNearEnd } from "../../workspace/collection-navigation";
import type { MediaMenusController } from "./action-menus";
import {
	LIST_LOAD_MORE_THRESHOLD_PX,
	LIST_ROW_ESTIMATE_PX,
	LIST_VIRTUAL_OVERSCAN,
	LIST_VIRTUALIZATION_THRESHOLD,
} from "./helpers";
import { SourceMediaListRow } from "./list-row";
import type { SourceMediaGridProps } from "./types";

export function SourceMediaListView(props: {
	gridProps: SourceMediaGridProps;
	scrollElement: Accessor<HTMLElement | undefined>;
	totalCount: Accessor<number>;
	disableContextMenu: Accessor<boolean>;
	isPreviewSelected: (id: string) => boolean;
	onSelectFromGesture: (
		media: Media,
		event: MouseEvent | KeyboardEvent,
	) => void;
	onToggleRowSelection: (media: Media) => void;
	onPrepareAndOpenMediaDetail: (media: Media) => void;
	menus: MediaMenusController;
}) {
	let tableBodyRef: HTMLTableSectionElement | undefined;
	let listLoadRequestPending = false;
	let listLoadRequestCount = -1;
	let listLoadWasFetching = false;

	createEffect(
		() => ({
			fetching: props.gridProps.isFetchingNextPage,
			resultCount: props.gridProps.mediaResults().length,
		}),
		({ fetching, resultCount }) => {
			if (fetching) {
				listLoadWasFetching = true;
				return;
			}
			if (listLoadWasFetching || resultCount !== listLoadRequestCount) {
				listLoadRequestPending = false;
				listLoadWasFetching = false;
			}
		},
	);

	const scrollTarget = () =>
		props.gridProps.scrollMode === "element"
			? (props.scrollElement() ?? undefined)
			: window;
	const handleScroll = () => {
		const target = scrollTarget();
		if (!target) return;
		if (
			!props.gridProps.hasNextPage ||
			props.gridProps.isFetchingNextPage ||
			props.gridProps.isFetchNextPageError ||
			!props.gridProps.onLoadMore ||
			listLoadRequestPending
		) {
			return;
		}

		const metrics =
			target instanceof HTMLElement
				? {
						contentSize: target.scrollHeight,
						scrollOffset: target.scrollTop,
						viewportSize: target.clientHeight,
					}
				: {
						contentSize: document.documentElement.scrollHeight,
						scrollOffset: window.scrollY,
						viewportSize: window.innerHeight,
					};
		if (
			!isCollectionScrollNearEnd({
				...metrics,
				threshold: LIST_LOAD_MORE_THRESHOLD_PX,
			})
		) {
			return;
		}

		listLoadRequestPending = true;
		listLoadRequestCount = props.gridProps.mediaResults().length;
		props.gridProps.onLoadMore();
	};

	createEventListener(scrollTarget, "scroll", handleScroll, { passive: true });
	createEffect(
		() =>
			[
				props.gridProps.mediaResults().length,
				props.gridProps.hasNextPage,
				scrollTarget(),
			] as const,
		([, , target]) => {
			if (!target) return;
			const frameId = requestAnimationFrame(handleScroll);
			return () => cancelAnimationFrame(frameId);
		},
	);
	const shouldVirtualizeList = createMemo(
		() =>
			Boolean(props.gridProps.enableVirtualization) &&
			props.gridProps.mediaResults().length > LIST_VIRTUALIZATION_THRESHOLD,
	);
	const listItemKey = createMemo(() => {
		const items = props.gridProps.mediaResults();
		return (index: number) => untrack(() => items[index]?.id ?? index);
	});
	const elementListVirtualizer = createVirtualizer<
		HTMLElement,
		HTMLTableRowElement
	>({
		get count() {
			return props.gridProps.mediaResults().length;
		},
		get enabled() {
			return (
				shouldVirtualizeList() &&
				props.gridProps.scrollMode === "element" &&
				props.scrollElement() !== undefined
			);
		},
		getScrollElement: () => props.scrollElement() ?? null,
		estimateSize: () => LIST_ROW_ESTIMATE_PX,
		get getItemKey() {
			return listItemKey();
		},
		overscan: LIST_VIRTUAL_OVERSCAN,
	});
	const windowListVirtualizer = createWindowVirtualizer<HTMLTableRowElement>({
		get count() {
			return props.gridProps.mediaResults().length;
		},
		get enabled() {
			return shouldVirtualizeList() && props.gridProps.scrollMode !== "element";
		},
		estimateSize: () => LIST_ROW_ESTIMATE_PX,
		get getItemKey() {
			return listItemKey();
		},
		overscan: LIST_VIRTUAL_OVERSCAN,
	});
	const activeListVirtualizer = () =>
		props.gridProps.scrollMode === "element"
			? elementListVirtualizer
			: windowListVirtualizer;
	const listVirtualItems = createMemo(() =>
		shouldVirtualizeList() ? activeListVirtualizer().getVirtualItems() : [],
	);
	const listPaddingTop = () => listVirtualItems()[0]?.start ?? 0;
	const listPaddingBottom = () => {
		const rows = listVirtualItems();
		if (rows.length === 0) return 0;
		const lastRow = rows[rows.length - 1];
		return Math.max(0, activeListVirtualizer().getTotalSize() - lastRow.end);
	};
	const listEntriesById = createMemo(
		() =>
			new Map(
				props.gridProps
					.mediaResults()
					.map((media, index) => [media.id, { media, index }]),
			),
	);
	const visibleListIds = createMemo(() => {
		const results = props.gridProps.mediaResults();
		if (!shouldVirtualizeList()) {
			return results.map((media) => media.id);
		}
		const items = listVirtualItems();
		if (items.length === 0) {
			return results
				.slice(0, Math.min(results.length, 24))
				.map((media) => media.id);
		}
		return items.flatMap((row) => {
			const media = results[row.index];
			return media ? [media.id] : [];
		});
	});
	const listColumnCount = () =>
		5 +
		(props.gridProps.isBulkSelectMode?.() ? 1 : 0) +
		(props.gridProps.renderListThumbnail ? 1 : 0) +
		(!props.disableContextMenu() ? 1 : 0);

	const focusListRowById = (mediaId: string): boolean => {
		const element = tableBodyRef?.querySelector<HTMLElement>(
			`tr[data-media-id="${CSS.escape(mediaId)}"]`,
		);
		if (!element) return false;
		element.focus({ preventScroll: true });
		return true;
	};

	return (
		<div class="overflow-hidden rounded-md border border-border bg-card">
			<Table class="w-full border-collapse text-left text-sm">
				<TableCaption class="sr-only mt-0">
					{t("sourceMediaGrid.mediaListValueItems", {
						value0: String(props.totalCount().toLocaleString()),
					})}
				</TableCaption>
				<TableHeader class="bg-muted text-xs text-muted-foreground">
					<TableRow class="hover:bg-transparent">
						<Show when={props.gridProps.isBulkSelectMode?.()}>
							<TableHead class="h-auto w-10 px-3 py-2" scope="col">
								<span class="sr-only">{t("jobsScreen.select")}</span>
							</TableHead>
						</Show>
						<Show when={props.gridProps.renderListThumbnail}>
							<TableHead class="h-auto w-14 px-2 py-2" scope="col">
								<span class="sr-only">{t("duplicates.preview")}</span>
							</TableHead>
						</Show>
						<TableHead class="h-auto px-3 py-2 font-medium" scope="col">
							{t("labels.name")}
						</TableHead>
						<TableHead
							class="hidden h-auto min-w-16 whitespace-nowrap px-3 py-2 font-medium sm:table-cell"
							scope="col"
						>
							{t("jobsScreen.type")}
						</TableHead>
						<TableHead
							class="hidden h-auto min-w-28 whitespace-nowrap px-3 py-2 font-medium md:table-cell"
							scope="col"
						>
							{t("sourceMediaGrid.dimensions")}
						</TableHead>
						<TableHead
							class="hidden h-auto min-w-20 whitespace-nowrap px-3 py-2 font-medium md:table-cell"
							scope="col"
						>
							{t("collectionInspector.size")}
						</TableHead>
						<TableHead
							class="hidden h-auto min-w-24 whitespace-nowrap px-3 py-2 font-medium lg:table-cell"
							scope="col"
						>
							{t("sourceMediaGrid.modified")}
						</TableHead>
						<Show when={!props.disableContextMenu()}>
							<TableHead class="h-auto w-12 px-2 py-2 text-right" scope="col">
								<span class="sr-only">{t("entityPanel.actions")}</span>
							</TableHead>
						</Show>
					</TableRow>
				</TableHeader>
				<TableBody
					class="divide-y divide-border"
					ref={(element: HTMLTableSectionElement) => {
						tableBodyRef = element;
					}}
				>
					<Show when={shouldVirtualizeList() && listPaddingTop() > 0}>
						<tr aria-hidden="true">
							{/* oxlint-disable-next-line jsx-a11y/control-has-associated-label -- Decorative spacer cell for virtualized table rows. */}
							<td class="p-0" colspan={listColumnCount()}>
								<div
									aria-hidden="true"
									class="virtualized-media-grid"
									style={{ "--media-grid-height": `${listPaddingTop()}px` }}
								/>
							</td>
						</tr>
					</Show>
					<For each={visibleListIds()}>
						{(id) => {
							const initialEntry = untrack(() => listEntriesById().get(id));
							if (!initialEntry) return;
							const entry = () => listEntriesById().get(id) ?? initialEntry;
							const media = createMemo(() => entry().media);
							const rowIndex = createMemo(() => entry().index);
							return (
								<SourceMediaListRow
									activeVirtualizer={activeListVirtualizer}
									disableContextMenu={props.disableContextMenu}
									gridProps={props.gridProps}
									id={id}
									isPreviewSelected={props.isPreviewSelected}
									media={media}
									menus={props.menus}
									onFocusRowById={focusListRowById}
									onPrepareAndOpenMediaDetail={
										props.onPrepareAndOpenMediaDetail
									}
									onScrollToIndex={(index) => {
										if (shouldVirtualizeList()) {
											activeListVirtualizer().scrollToIndex(index, {
												align: "auto",
											});
										}
									}}
									onSelectFromGesture={props.onSelectFromGesture}
									onToggleRowSelection={props.onToggleRowSelection}
									rowIndex={rowIndex}
									shouldVirtualizeList={shouldVirtualizeList}
								/>
							);
						}}
					</For>
					<Show when={shouldVirtualizeList() && listPaddingBottom() > 0}>
						<tr aria-hidden="true">
							{/* oxlint-disable-next-line jsx-a11y/control-has-associated-label -- Decorative spacer cell for virtualized table rows. */}
							<td class="p-0" colspan={listColumnCount()}>
								<div
									aria-hidden="true"
									class="virtualized-media-grid"
									style={{ "--media-grid-height": `${listPaddingBottom()}px` }}
								/>
							</td>
						</tr>
					</Show>
				</TableBody>
			</Table>
		</div>
	);
}
