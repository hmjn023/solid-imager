import { thumbnailTransitionName } from "../media-transition";
import type { Media } from "@solid-imager/core/media";
import { getLocale, t } from "@solid-imager/i18n";
import type { Accessor } from "solid-js";
import { createEffect, Show } from "solid-js";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../../primitives/checkbox";
import { mediaTypeLabel } from "../../shared/display-labels";
import {
	isFineMediaPointer,
	isModifiedSelectionClick,
	isPlainPrimaryClick,
} from "../media-preview-selection";
import { TableCell, TableHead, TableRow } from "../../primitives/table";
import {
	getCollectionNavigationIndex,
	isCollectionNavigationKey,
} from "../../workspace/collection-navigation";
import {
	MediaActionMenuTrigger,
	type MediaMenusController,
} from "./action-menus";
import {
	formatMediaFileSize,
	getListRowSubtitle,
	isRowClickTarget,
} from "./helpers";
import type { SourceMediaGridProps } from "./types";

export function SourceMediaListRow(props: {
	id: string;
	media: Accessor<Media>;
	rowIndex: Accessor<number>;
	gridProps: SourceMediaGridProps;
	disableContextMenu: Accessor<boolean>;
	isPreviewSelected: (id: string) => boolean;
	shouldVirtualizeList: Accessor<boolean>;
	activeVirtualizer: Accessor<{
		measureElement: (element: HTMLTableRowElement) => void;
	}>;
	onScrollToIndex: (index: number) => void;
	onFocusRowById: (mediaId: string) => boolean;
	onSelectFromGesture: (
		media: Media,
		event: MouseEvent | KeyboardEvent,
	) => void;
	onToggleRowSelection: (media: Media) => void;
	onPrepareAndOpenMediaDetail: (media: Media) => void;
	menus: MediaMenusController;
}) {
	let rowElement: HTMLTableRowElement | undefined;

	createEffect(
		() =>
			props.shouldVirtualizeList()
				? {
						index: props.rowIndex(),
						virtualizer: props.activeVirtualizer(),
					}
				: undefined,
		(row) => {
			if (rowElement) row?.virtualizer.measureElement(rowElement);
		},
	);

	const isSelected = () =>
		props.gridProps.isBulkSelectMode?.()
			? props.gridProps.isSelected?.(props.id)
			: props.isPreviewSelected(props.id);

	const subtitle = () =>
		getListRowSubtitle(props.media(), {
			sourceName: props.gridProps.getSourceName?.(props.media().mediaSourceId),
			locale: getLocale(),
		});

	return (
		<TableRow
			aria-label={t("sourceMediaGrid.valueValue", {
				value0: String(props.media().fileName),
				value1: String(props.media().filePath),
			})}
			aria-selected={
				isSelected() === undefined ? undefined : isSelected() ? "true" : "false"
			}
			class={
				isSelected()
					? "bg-accent outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring hover:bg-accent"
					: "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring hover:bg-muted"
			}
			data-index={props.rowIndex()}
			data-media-id={props.id}
			onClick={(event) => {
				if (!isRowClickTarget(event.currentTarget, event.target)) return;
				const bulk = props.gridProps.isBulkSelectMode?.();
				if (
					props.gridProps.onSelectMedia &&
					isModifiedSelectionClick(event) &&
					(bulk || isFineMediaPointer(event))
				) {
					event.preventDefault();
					props.onSelectFromGesture(props.media(), event);
				} else if (!isPlainPrimaryClick(event)) {
					return;
				} else if (bulk) {
					props.onToggleRowSelection(props.media());
				} else if (
					props.gridProps.onPreviewSelect &&
					isFineMediaPointer(event)
				) {
					props.gridProps.onPreviewSelect?.(props.media());
				} else if (props.gridProps.onOpenMediaDetail) {
					props.onPrepareAndOpenMediaDetail(props.media());
					return;
				}
				event.currentTarget.focus({ preventScroll: true });
			}}
			onContextMenu={() => props.menus.setContextMenuTarget(props.media())}
			onDblClick={(event) => {
				if (
					!isRowClickTarget(event.currentTarget, event.target) ||
					props.gridProps.isBulkSelectMode?.() ||
					!props.gridProps.onPreviewSelect ||
					!isPlainPrimaryClick(event) ||
					!isFineMediaPointer(event)
				) {
					return;
				}
				props.onPrepareAndOpenMediaDetail(props.media());
			}}
			onKeyDown={(event) => {
				if (
					event.target !== event.currentTarget ||
					event.altKey ||
					event.ctrlKey ||
					event.metaKey
				) {
					return;
				}
				if (
					event.key === "Delete" &&
					!event.shiftKey &&
					props.gridProps.onDelete
				) {
					event.preventDefault();
					if (!event.repeat) props.gridProps.onDelete(props.id);
					return;
				}
				if (
					isCollectionNavigationKey(event.key) &&
					event.key !== "ArrowLeft" &&
					event.key !== "ArrowRight" &&
					!event.shiftKey
				) {
					const nextIndex = getCollectionNavigationIndex({
						columnCount: 1,
						currentIndex: props.rowIndex(),
						itemCount: props.gridProps.mediaResults().length,
						key: event.key,
						pageRowCount: 10,
					});
					if (nextIndex !== null) {
						const nextMedia = props.gridProps.mediaResults()[nextIndex];
						if (nextMedia) {
							event.preventDefault();
							props.gridProps.onPreviewSelect?.(nextMedia);
							props.onScrollToIndex(nextIndex);
							if (!props.onFocusRowById(nextMedia.id)) {
								requestAnimationFrame(() => {
									props.onFocusRowById(nextMedia.id);
								});
							}
						}
					}
					return;
				}
				if (event.shiftKey) return;
				if (
					event.key === "Enter" &&
					(props.gridProps.isBulkSelectMode?.() ||
						props.gridProps.onOpenMediaDetail)
				) {
					event.preventDefault();
					if (event.repeat) return;
					if (props.gridProps.isBulkSelectMode?.())
						props.onToggleRowSelection(props.media());
					else props.onPrepareAndOpenMediaDetail(props.media());
				}
				if (event.key === " ") event.preventDefault();
			}}
			onKeyUp={(event) => {
				if (
					event.target !== event.currentTarget ||
					event.key !== " " ||
					event.altKey ||
					event.repeat
				) {
					return;
				}
				event.preventDefault();
				if (
					props.gridProps.onSelectMedia &&
					(event.shiftKey || event.ctrlKey || event.metaKey)
				) {
					props.onSelectFromGesture(props.media(), event);
				} else if (
					props.gridProps.onToggleSelect ||
					props.gridProps.onSelectMedia
				) {
					props.onToggleRowSelection(props.media());
				} else {
					props.gridProps.onPreviewSelect?.(props.media());
				}
			}}
			ref={(element) => {
				rowElement = element;
			}}
			tabindex={
				props.gridProps.onPreviewSelect ||
				props.gridProps.onOpenMediaDetail ||
				props.gridProps.onToggleSelect ||
				props.gridProps.onSelectMedia
					? 0
					: undefined
			}
		>
			<Show when={props.gridProps.isBulkSelectMode?.()}>
				<TableCell class="relative isolate px-3 py-2">
					<Checkbox
						stretchToParent
						checked={props.gridProps.isSelected?.(props.id) ?? false}
						class="flex min-h-11 items-center justify-center sm:min-h-10"
						data-collection-row-control=""
						onChange={() => props.onToggleRowSelection(props.media())}
						onClick={(event: MouseEvent) => event.stopPropagation()}
					>
						<CheckboxControl />
						<CheckboxLabel class="contents">
							<span class="sr-only">
								{t("sourceMediaGrid.selectValue", {
									value0: String(props.media().fileName),
								})}
							</span>
						</CheckboxLabel>
					</Checkbox>
				</TableCell>
			</Show>
			<Show when={props.gridProps.renderListThumbnail}>
				{(renderThumbnail) => (
					<TableCell class="w-14 px-2 py-1.5">
						<div
							data-motion-image={
								props.media().mediaType === "image"
									? props.media().id
									: undefined
							}
							style={{
								"--thumbnail-transition": thumbnailTransitionName(
									props.media().id,
								),
							}}
							class="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded bg-muted text-label-xs text-muted-foreground [&_img]:h-full [&_img]:w-full [&_img]:object-cover"
						>
							<Show
								fallback={
									<span aria-hidden="true">
										{mediaTypeLabel(props.media().mediaType)}
									</span>
								}
								when={props.media().mediaType !== "audio"}
							>
								{renderThumbnail()(props.media())}
							</Show>
						</div>
					</TableCell>
				)}
			</Show>
			<TableHead
				aria-label={t("sourceMediaGrid.valueValue", {
					value0: String(props.media().fileName),
					value1: String(props.media().filePath),
				})}
				class="h-auto max-w-0 px-3 py-2 font-normal text-foreground sm:max-w-dialog-reading"
				scope="row"
			>
				<div class="min-h-10 w-full min-w-0 px-1 py-1 text-left">
					<span
						class="block truncate font-medium text-foreground"
						title={props.media().fileName}
					>
						{props.media().fileName}
					</span>
					<Show when={subtitle().text}>
						<span
							class="mt-0.5 block truncate text-muted-foreground text-xs"
							title={subtitle().title}
						>
							{subtitle().text}
						</span>
					</Show>
				</div>
			</TableHead>
			<TableCell class="hidden whitespace-nowrap px-3 py-2 text-muted-foreground sm:table-cell">
				{mediaTypeLabel(props.media().mediaType)}
			</TableCell>
			<TableCell class="hidden whitespace-nowrap px-3 py-2 text-muted-foreground tabular-nums md:table-cell">
				{props.media().width && props.media().height
					? `${props.media().width} × ${props.media().height}`
					: "—"}
			</TableCell>
			<TableCell class="hidden whitespace-nowrap px-3 py-2 text-muted-foreground tabular-nums md:table-cell">
				{formatMediaFileSize(props.media().fileSize)}
			</TableCell>
			<TableCell class="hidden whitespace-nowrap px-3 py-2 text-muted-foreground tabular-nums lg:table-cell">
				{props.media().modifiedAt.toLocaleDateString(getLocale())}
			</TableCell>
			<Show when={!props.disableContextMenu()}>
				<TableCell class="px-2 py-2 text-right">
					<Show when={props.menus.hasActions(props.media())}>
						<MediaActionMenuTrigger
							fileName={props.media().fileName}
							inList
							isOpen={Boolean(props.menus.openActionTrigger[props.id])}
							mediaId={props.id}
							onOpen={props.menus.openActionMenu}
						/>
					</Show>
				</TableCell>
			</Show>
		</TableRow>
	);
}
