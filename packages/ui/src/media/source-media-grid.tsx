import { createEventListener } from "@solid-primitives/event-listener";
import { thumbnailTransitionName } from "./media-transition";
import type { Media } from "@solid-imager/core/media";
import { t } from "@solid-imager/i18n";
import {
	createMemo,
	createProjection,
	createSignal,
	Match,
	onSettled,
	Show,
	Switch,
} from "solid-js";

import { MediaGridSelectionControlContext } from "./media-grid-item";
import { createMediaPreviewSelectHandler } from "./media-preview-selection";
import { MediaTileGrid } from "./media-tile-grid";
import {
	createMediaMenusController,
	MediaActionMenuTrigger,
	MediaCollectionMenus,
} from "./source-media-grid/action-menus";
import {
	SourceMediaEmptyState,
	SourceMediaErrorState,
	SourceMediaLoadMoreSentinel,
	SourceMediaOfflineState,
	SourceMediaPendingState,
} from "./source-media-grid/empty-and-error-states";
import {
	findMediaFromEventTarget,
	selectionModeFromEvent,
} from "./source-media-grid/helpers";
import { SourceMediaListView } from "./source-media-grid/list-view";
import type {
	SourceMediaGridProps,
	SourceMediaViewMode,
} from "./source-media-grid/types";

export type { SourceMediaGridProps, SourceMediaViewMode };

export function SourceMediaGrid(props: SourceMediaGridProps) {
	const showResultCount = () => props.showResultCount ?? true;
	const showEmptyState = () => props.showEmptyState ?? true;
	const disableContextMenu = () => props.disableContextMenu ?? false;
	const viewMode = () => props.viewMode?.() ?? "grid";
	const totalCount = () => props.totalCount ?? props.mediaResults().length;

	const previewSelection = createProjection<Record<string, true>>((draft) => {
		const selectedId = props.previewSelectedMediaId?.();
		for (const id of Object.keys(draft)) delete draft[id];
		if (selectedId) draft[selectedId] = true;
	}, {});
	const isPreviewSelected = (id: string) => previewSelection[id] === true;

	const selectFromGesture = (
		media: Media,
		event: MouseEvent | KeyboardEvent,
	) => {
		const mode = selectionModeFromEvent(event);
		const previewId = props.previewSelectedMediaId?.();
		if (
			(mode === "range" || mode === "additive-range") &&
			!props.isBulkSelectMode?.() &&
			previewId &&
			previewId !== media.id
		) {
			props.onSelectMedia?.(previewId, "replace");
		}
		props.onSelectMedia?.(media.id, mode);
		props.onPreviewSelect?.(media);
	};

	const toggleRowSelection = (media: Media) => {
		if (props.onToggleSelect) props.onToggleSelect(media.id);
		else props.onSelectMedia?.(media.id, "toggle");
	};

	const prepareAndOpenMediaDetail = (media: Media) => {
		props.onPrepareMediaDetail?.(media);
		props.onOpenMediaDetail?.(media);
	};

	const [collectionRoot, setCollectionRoot] = createSignal<HTMLDivElement>();
	const [scrollElement, setScrollElement] = createSignal<HTMLElement>();
	const [loadMoreTarget, setLoadMoreTarget] = createSignal<HTMLDivElement>();

	const menus = createMediaMenusController(
		props,
		collectionRoot,
		prepareAndOpenMediaDetail,
	);

	onSettled(() => {
		setScrollElement(
			collectionRoot()?.closest<HTMLElement>("[data-media-scroll]") ??
				undefined,
		);
	});

	const handleMediaDragStart = (event: DragEvent) => {
		if (findMediaFromEventTarget(props.mediaResults(), event.target)) {
			event.preventDefault();
		}
	};

	createEventListener(collectionRoot, "dragstart", handleMediaDragStart);
	const gridLoadMore = createMemo(() =>
		props.hasNextPage &&
		!props.isFetchingNextPage &&
		!props.isFetchNextPageError &&
		props.state().fetchState === "idle" &&
		viewMode() !== "list"
			? props.onLoadMore
			: undefined,
	);

	const hasQuickSelect = () =>
		Boolean(props.onToggleSelect || props.onSelectMedia);

	const mediaAspectRatio = (media: Media) =>
		media.width && media.height ? media.width / media.height : 4 / 3;
	const GridContent = () => (
		<MediaGridSelectionControlContext value={hasQuickSelect()}>
			<MediaTileGrid
				delegateTileLinks
				masonryAspectRatio={viewMode() === "fit" ? mediaAspectRatio : undefined}
				density={props.density?.()}
				placeholderLabel={(media) => media.fileName}
				hasThumbnail={(media) => media.mediaType !== "audio"}
				items={props.mediaResults()}
				ariaLabel={t("sourceMediaScreen.mediaList")}
				itemAspectRatio={props.itemAspectRatio}
				enableVirtualization={props.enableVirtualization}
				scrollMode={props.scrollMode}
				onNavigate={props.onPreviewSelect}
				onDelete={props.onDelete}
				loadMoreTarget={loadMoreTarget}
				onNearEnd={gridLoadMore()}
				renderItem={(media, imageLoadPolicy, priority) => {
					const tile = props.renderItem(media, {
						get detailHash() {
							return props.getDetailHash?.(media.id);
						},
						imageLoadPolicy,
						priority,
						onContextMenu: menus.onContextMenuHandler(media),
						onOpenMediaDetail: props.onOpenMediaDetail
							? () => props.onOpenMediaDetail?.(media)
							: undefined,
						onPrepareMediaDetail: () => props.onPrepareMediaDetail?.(media),
						get isBulkSelectMode() {
							return props.isBulkSelectMode?.();
						},
						get isSelected() {
							return props.isSelected?.(media.id);
						},
						onToggleSelect: props.onToggleSelect
							? () => props.onToggleSelect?.(media.id)
							: undefined,
						get onPreviewSelect() {
							return createMediaPreviewSelectHandler(
								media,
								props.onPreviewSelect,
							);
						},
						onSelectGesture: props.onSelectMedia
							? (event) => selectFromGesture(media, event)
							: undefined,
						get isPreviewSelected() {
							return isPreviewSelected(media.id);
						},
					});
					const selected = () => Boolean(props.isSelected?.(media.id));
					const bulkActive = () => Boolean(props.isBulkSelectMode?.());

					return (
						<div
							data-motion-image={
								media.mediaType === "image" ? media.id : undefined
							}
							style={{
								"--thumbnail-transition": thumbnailTransitionName(media.id),
							}}
							class="group/tile relative min-w-0 in-data-[masonry]:h-full"
						>
							{tile}
							<Show when={hasQuickSelect()}>
								<button
									aria-label={
										selected()
											? t("sourceMediaGrid.deselectValue", {
													value0: media.fileName,
												})
											: t("sourceMediaGrid.selectValue", {
													value0: media.fileName,
												})
									}
									aria-pressed={selected() ? "true" : "false"}
									class={[
										"absolute top-1.5 left-1.5 z-20 flex size-6 items-center justify-center rounded-full border shadow-sm backdrop-blur-xs outline-none motion-safe:transition-all focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
										selected()
											? "border-primary bg-primary text-primary-foreground opacity-100"
											: bulkActive()
												? "border-white/90 bg-black/45 text-white opacity-100 hover:bg-black/65"
												: "border-white/90 bg-black/45 text-white opacity-0 hover:bg-black/65 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100",
									]}
									data-media-select-button={media.id}
									onClick={(event) => {
										event.preventDefault();
										event.stopPropagation();
										if (props.onSelectMedia && event.shiftKey) {
											selectFromGesture(media, event);
										} else {
											toggleRowSelection(media);
										}
									}}
									onPointerDown={(event) => {
										event.stopPropagation();
									}}
									type="button"
								>
									{/* Keep the repeated tile controls static during hydration. */}
									<svg
										aria-hidden="true"
										width="14"
										height="14"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-linecap="round"
										stroke-linejoin="round"
										class={[
											"motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out",
											selected()
												? "opacity-100"
												: "opacity-80 motion-safe:scale-75",
										]}
										stroke-width={selected() ? 2.75 : 2}
									>
										<path d="M20 6 9 17l-5-5" />
									</svg>
								</button>
							</Show>
							<Show when={!disableContextMenu() && menus.hasActions(media)}>
								<MediaActionMenuTrigger
									fileName={media.fileName}
									isOpen={Boolean(menus.openActionTrigger[media.id])}
									mediaId={media.id}
									onOpen={menus.openActionMenu}
								/>
							</Show>
						</div>
					);
				}}
			/>
		</MediaGridSelectionControlContext>
	);

	const CollectionContent = () => (
		<Show fallback={<GridContent />} when={viewMode() === "list"}>
			<SourceMediaListView
				disableContextMenu={disableContextMenu}
				gridProps={props}
				isPreviewSelected={isPreviewSelected}
				menus={menus}
				onPrepareAndOpenMediaDetail={prepareAndOpenMediaDetail}
				onSelectFromGesture={selectFromGesture}
				onToggleRowSelection={toggleRowSelection}
				scrollElement={scrollElement}
				totalCount={totalCount}
			/>
		</Show>
	);

	return (
		<div
			class="min-h-0 min-w-0 space-y-4"
			data-media-view={viewMode()}
			ref={setCollectionRoot}
			tabindex={disableContextMenu() ? undefined : -1}
		>
			<Switch>
				<Match when={props.state().phase === "pending"}>
					<SourceMediaPendingState
						density={props.density?.()}
						itemAspectRatio={props.itemAspectRatio}
						scrollMode={props.scrollMode}
						viewMode={viewMode()}
					/>
				</Match>
				<Match when={props.state().phase === "error"}>
					<SourceMediaErrorState
						error={props.state().error}
						errorTitle={props.errorTitle}
						onRetry={props.onRetry}
					/>
				</Match>
				<Match when={props.state().phase === "offline"}>
					<SourceMediaOfflineState onRetry={props.onRetry} />
				</Match>
				<Match
					when={
						props.state().phase === "data" || props.state().phase === "empty"
					}
				>
					{/* Result count */}
					<Show when={showResultCount() && props.mediaResults().length > 0}>
						<div class="mb-4 flex min-w-0 items-center justify-between gap-3">
							<p class="text-muted-foreground text-sm">
								{t("sourceMediaGrid.valueResults", {
									value0: String(totalCount()),
								})}
							</p>
						</div>
					</Show>

					{/* Grid and list share the same target-safe context menu. */}
					<Show fallback={<CollectionContent />} when={!disableContextMenu()}>
						<MediaCollectionMenus
							collectionRoot={collectionRoot}
							gridProps={props}
							menus={menus}
							onPrepareAndOpenMediaDetail={prepareAndOpenMediaDetail}
							viewMode={viewMode}
						>
							<CollectionContent />
						</MediaCollectionMenus>
					</Show>

					{/* Empty state */}
					<Show when={showEmptyState() && props.state().phase === "empty"}>
						<SourceMediaEmptyState
							emptyState={props.emptyState}
							onClearSearch={props.onClearSearch}
						/>
					</Show>

					{/* Load more sentinel */}
					<SourceMediaLoadMoreSentinel
						hasNextPage={props.hasNextPage}
						isFetchingNextPage={props.isFetchingNextPage}
						isFetchNextPageError={props.isFetchNextPageError}
						onLoadMore={props.onLoadMore}
						onRef={(el) => {
							setLoadMoreTarget(el);
							props.setLoadMoreRef(el);
						}}
					/>
				</Match>
			</Switch>
		</div>
	);
}
