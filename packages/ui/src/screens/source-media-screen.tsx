import { useRenderedSearchState } from "../search/search-initial-state";
import { t } from "@solid-imager/i18n";
import Upload from "@lucide/solid/icons/upload";
import {
	createFileInputController,
	FileInput,
	FileInputTrigger,
} from "@ui-sdk/solid/file-input";
import { createSignal, onSettled, Show } from "solid-js";
import {
	EmptyState,
	FilterErrorBanner,
	QueryStatus,
} from "../primitives/async-state";
import { Button } from "../primitives/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "../primitives/dropdown-menu";
import { MediaDeleteDialog } from "../media/media-delete-dialog";
import {
	ListSkeleton,
	LoadingRegion,
	type MediaGridDensity,
	MediaGridSkeleton,
	parseMediaGridDensity,
} from "../primitives/skeleton";
import { isSourceMediaViewMode } from "../media/source-media-grid/types";
import {
	SourceMediaGrid,
	type SourceMediaViewMode,
} from "../media/source-media-grid";
import {
	clearPresetFilters,
	hasSearchConditions,
} from "../stores/search-store";
import { readUiStorageValue, UI_STORAGE_KEYS } from "../shared/ui-storage";
import { CollectionBulkActions } from "../workspace/collection-bulk-actions";
import {
	CollectionInspector,
	createCollectionInspector,
} from "../workspace/collection-inspector";
import { Ellipsis, Image, RefreshCw } from "../workspace/icons";
import { SearchToolbar } from "../workspace/search-toolbar";
import type { SourceMediaScreenProps } from "./source-media-screen.types";

const EMPTY_FILE_SELECTION: File[] = [];

/** Renders a source collection with search, upload, preview, and optional virtualized results. */
export function SourceMediaScreen(props: SourceMediaScreenProps) {
	const searchState = useRenderedSearchState();
	const [isMounted, setIsMounted] = createSignal(false);
	const [viewMode, setViewMode] = createSignal<SourceMediaViewMode>("grid");
	const [gridDensity, setGridDensity] =
		createSignal<MediaGridDensity>("default");
	const filePicker = createFileInputController();
	const page = () => props.page;
	const inspector = createCollectionInspector({
		enabled: () => Boolean(props.renderMediaPreview),
		media: () => page().mediaResults(),
		phase: () => page().contentState().phase,
	});
	const filterStates = () => Object.values(page().filterStates());
	const hasFilterError = () =>
		filterStates().some(
			(state) => state.phase === "error" || state.phase === "offline",
		);
	const hasOfflineStatus = () => {
		const state = page().contentState();
		return state.fetchState === "paused" && state.data !== undefined;
	};
	const shouldRenderGrid = () =>
		!props.enableVirtualization ||
		isMounted() ||
		page().contentState().data !== undefined;
	const showEmptySource = () =>
		shouldRenderGrid() &&
		page().contentState().phase === "empty" &&
		page().resultsCurrent() &&
		!hasSearchConditions(searchState());
	const clearSearch = () => {
		clearPresetFilters();
		page().handleSearch();
	};
	const matchedRegionHash = (mediaId: string) => {
		const regionId = page().getMatchedRegionId(mediaId);
		return regionId ? `region-${regionId}` : undefined;
	};
	const openMediaDetail = (media: import("@solid-imager/core/media").Media) =>
		props.onOpenMediaDetail?.(
			media,
			page().mediaResults(),
			matchedRegionHash(media.id),
		);
	const prepareMediaDetail = (
		media: import("@solid-imager/core/media").Media,
	) => props.onPrepareMediaDetail?.(media, page().mediaResults());
	const updateViewMode = (mode: SourceMediaViewMode) => {
		setViewMode(mode);
		try {
			localStorage.setItem(UI_STORAGE_KEYS.sourceViewMode, mode);
		} catch {
			// Storage can be unavailable in hardened browser contexts.
		}
	};
	const updateGridDensity = (density: MediaGridDensity) => {
		setGridDensity(density);
		try {
			localStorage.setItem(UI_STORAGE_KEYS.gridDensity, density);
		} catch {
			// Storage can be unavailable in hardened browser contexts.
		}
	};

	onSettled(() => {
		setIsMounted(true);
		try {
			const storedMode = readUiStorageValue(
				localStorage,
				UI_STORAGE_KEYS.sourceViewMode,
			);
			if (isSourceMediaViewMode(storedMode)) {
				setViewMode(storedMode);
			}
			setGridDensity(
				parseMediaGridDensity(
					readUiStorageValue(localStorage, UI_STORAGE_KEYS.gridDensity),
				),
			);
		} catch {
			// Keep the SSR-safe default when storage cannot be read.
		}
	});

	return (
		<section
			aria-label={t("sourceMediaScreen.mediaUploadArea")}
			class="flex h-full min-h-0 min-w-0 flex-col bg-background"
			onDragOver={(event) => {
				event.preventDefault();
				event.stopPropagation();
			}}
			onDrop={(event) => {
				event.preventDefault();
				event.stopPropagation();
				const files = event.dataTransfer?.files;
				if (files?.length) filePicker.setValue(Array.from(files));
			}}
		>
			<SearchToolbar
				actions={
					<Show when={!showEmptySource()}>
						<div class="flex items-center gap-1.5 sm:gap-2">
							<FileInputTrigger
								class="min-h-11 sm:min-h-9"
								controller={filePicker}
								render={(partProps) => <Button {...partProps} size="sm" />}
							>
								<Upload aria-hidden="true" size={15} />
								{t("actions.add")}
							</FileInputTrigger>
							<DropdownMenu placement="bottom-end">
								<DropdownMenuTrigger
									aria-label={t("mediaActions.moreActions")}
									class="flex size-11 shrink-0 items-center justify-center rounded-md border border-input bg-card p-0 text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:size-9"
									title={t("mediaActions.moreActions")}
								>
									<Ellipsis aria-hidden="true" size={16} />
								</DropdownMenuTrigger>
								<DropdownMenuContent class="workspace-theme w-56 p-1">
									<DropdownMenuItem
										class="min-h-9"
										disabled={
											page().isSyncingMedia() ||
											page().mediaResults().length === 0
										}
										onSelect={() => {
											void page().handleSyncLoadedMedia();
										}}
									>
										<RefreshCw aria-hidden="true" size={14} />
										{page().isSyncingMedia()
											? t("status.syncing")
											: t("sourceMediaScreen.syncLoadedItems")}
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						</div>
					</Show>
				}
				bulkSelection={
					props.onEnterBulkSelectMode && page().mediaResults().length > 0
						? {
								active: props.isBulkSelectMode?.() ?? false,
								onEnter: props.onEnterBulkSelectMode,
								onClear: props.onClearSelection,
							}
						: undefined
				}
				context="source"
				filterData={page().filterData()}
				inspectorToggle={
					inspector.canToggle()
						? { isOpen: inspector.isOpen(), onToggle: inspector.toggle }
						: undefined
				}
				itemCount={page().totalCount()}
				isUpdating={page().contentState().fetchState === "background-fetching"}
				onSearch={page().handleSearch}
				presetClient={page().presetClient}
				sourceName={
					props.mediaSourceName?.() ?? t("sourceMediaScreen.mediaList")
				}
				updatingLabel={t("sourceMediaScreen.updatingMediaList")}
				gridDensity={gridDensity()}
				onGridDensityChange={updateGridDensity}
				onViewModeChange={updateViewMode}
				viewMode={viewMode()}
			/>

			<Show when={props.renderJobProgress && page().jobProgress()}>
				{props.renderJobProgress?.({ jobProgress: page().jobProgress })}
			</Show>
			<Show when={hasFilterError() || hasOfflineStatus()}>
				<div class="shrink-0 px-3 pt-3 sm:px-4">
					<Show when={hasFilterError()}>
						<FilterErrorBanner
							class="mb-2"
							message={t(
								"sourceMediaScreen.someSearchFiltersCouldNotBeLoadedYouCan",
							)}
							onRetry={props.onRetryFilters}
						/>
					</Show>
					<Show when={hasOfflineStatus()}>
						<QueryStatus
							fetchState={page().contentState().fetchState}
							hasData={page().contentState().data !== undefined}
							hideWhenIdle
							offlineLabel={t("sourceMediaScreen.offlineShowingSavedData")}
							updatingLabel={t("sourceMediaScreen.updatingMediaList")}
						/>
					</Show>
				</div>
			</Show>

			<div class="flex min-h-0 flex-1 overflow-hidden">
				<div
					class="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 sm:px-4 scrollbar-stable"
					data-media-results
					data-results-updating={
						!page().resultsCurrent() &&
						page().contentState().fetchState === "background-fetching"
							? ""
							: undefined
					}
					data-media-scroll={page().mediaSourceId() ?? "source-media"}
				>
					<Show
						fallback={
							<LoadingRegion label={t("sourceMediaScreen.loadingMediaList")}>
								<Show
									fallback={
										<MediaGridSkeleton
											aspectRatio="4/3"
											density={gridDensity()}
										/>
									}
									when={viewMode() === "list"}
								>
									<ListSkeleton />
								</Show>
							</LoadingRegion>
						}
						when={shouldRenderGrid()}
					>
						<SourceMediaGrid
							contextMenuMediaId={page().contextMenuMediaId}
							density={gridDensity}
							detailBasePath={props.detailBasePath}
							getSourceName={() => props.mediaSourceName?.()}
							emptyState={
								showEmptySource() ? (
									<EmptyState
										description={t("sourceMediaScreen.addOrDropMedia")}
										icon={<Image size={20} />}
										title={t("sourceMediaScreen.noMediaYet")}
									>
										<FileInputTrigger
											controller={filePicker}
											render={(partProps) => <Button {...partProps} />}
										>
											<Upload aria-hidden="true" size={16} />
											{t("actions.add")}
										</FileInputTrigger>
									</EmptyState>
								) : undefined
							}
							enableVirtualization={props.enableVirtualization}
							getDetailHash={matchedRegionHash}
							hasNextPage={page().mediaQuery.hasNextPage}
							isBulkSelectMode={props.isBulkSelectMode}
							isFetchingNextPage={page().isFetchingNextPage()}
							isFetchNextPageError={page().mediaQuery.isFetchNextPageError}
							itemAspectRatio={4 / 3}
							isSelected={props.isSelected}
							mediaResults={page().mediaResults}
							mediaSourceId={page().mediaSourceId}
							onOpenMediaDetail={
								props.onOpenMediaDetail ? openMediaDetail : undefined
							}
							onPrepareMediaDetail={prepareMediaDetail}
							onMerge={props.onMerge}
							onBulkAction={props.onBulkAction}
							onClearSelection={props.onClearSelection}
							onClearSearch={
								page().resultsCurrent() && hasSearchConditions(searchState())
									? clearSearch
									: undefined
							}
							onCopyMove={page().handleCopyMove}
							onDelete={page().handleDelete}
							onFindSimilar={props.onFindSimilar}
							onLoadMore={() => {
								void page().fetchNextPage();
							}}
							onPreviewSelect={inspector.previewSelection()}
							onRetry={async () => {
								await page().mediaQuery.refetch();
							}}
							onSelectMedia={props.onSelectMedia}
							onSyncSingleMedia={(mediaId) => {
								void page().handleSyncSingleMedia(mediaId);
							}}
							onToggleSelect={props.onToggleSelect}
							renderItem={props.renderItem}
							renderListThumbnail={props.renderMediaPreview}
							previewSelectedMediaId={inspector.previewId}
							selectedCount={props.selectedCount}
							setContextMenuMediaId={page().setContextMenuMediaId}
							setLoadMoreRef={page().setLoadMoreRef}
							showOpenInNewTab={props.showOpenInNewTab}
							showResultCount={false}
							scrollMode="element"
							state={page().contentState}
							totalCount={page().totalCount()}
							viewMode={viewMode}
						/>
					</Show>
				</div>
				<Show when={inspector.shouldRender() && props.renderMediaPreview}>
					{(renderPreview) => (
						<CollectionInspector
							media={inspector.media()}
							onClose={inspector.close}
							onOpenDetail={
								props.onOpenMediaDetail ? openMediaDetail : undefined
							}
							renderPreview={renderPreview()}
							isWide={inspector.isWide()}
							sourceName={props.mediaSourceName?.()}
						/>
					)}
				</Show>
			</div>
			<CollectionBulkActions
				active={Boolean(props.isBulkSelectMode?.())}
				media={page().mediaResults}
				selectedIds={props.selectedIds}
				loadedCount={page().mediaResults().length}
				selectedCount={props.selectedCount?.() ?? 0}
				onSelectAll={props.onSelectAll}
				onMerge={props.onMerge}
				onBulkAction={props.onBulkAction}
				onClearSelection={props.onClearSelection}
				testId="bulk-actions-bar"
			/>

			<FileInput
				accept="image/*,video/*,audio/*,.psd,.json"
				announcement={() => null}
				class="hidden"
				controller={filePicker}
				multiple
				onValueChange={(files, details) => {
					// The upload flow owns the files. Keep the picker empty for the next selection.
					details.cancel();
					// A scoped drop bypasses the picker's filter.
					if (details.reason === "imperative") {
						page().openUploadWithFiles(files);
					}
					if (details.reason === "picker" && details.rejected.length === 0) {
						void page().acceptPickedFiles(files);
					}
				}}
				onReject={(_files, details) => {
					// The picker filter is a hint. Forward the full choice when it was overridden.
					const input = details.event?.target;
					if (
						details.reason === "picker" &&
						input instanceof HTMLInputElement &&
						input.files
					) {
						void page().acceptPickedFiles(Array.from(input.files));
					}
				}}
				value={EMPTY_FILE_SELECTION}
			/>

			{(() => {
				const UploadModal = props.uploadModalComponent;
				return (
					<UploadModal
						sourceId={page().mediaSourceId()}
						initialFile={page().fileToUpload()}
						initialFiles={page().filesToUpload()}
						isOpen={page().showUploadModal()}
						onClose={() => {
							page().setShowUploadModal(false);
							page().setPastedUrl(null);
							page().setFilesToUpload([]);
						}}
						onUpload={page().handleUpload}
						pastedUrl={page().pastedUrl()}
					/>
				);
			})()}

			<MediaDeleteDialog
				open={page().deleteDialogOpen()}
				fileName={page().deleteFileName()}
				isSubmitting={page().isDeletingMedia()}
				error={page().deleteError()}
				onOpenChange={page().setDeleteDialogOpen}
				onConfirm={page().confirmDelete}
			/>

			{(() => {
				const MoveCopyDialog = props.moveCopyDialogComponent;
				return (
					<MoveCopyDialog
						currentSourceId={page().moveCopySourceId() ?? ""}
						mode={page().moveCopyMode()}
						onConfirm={page().handleConfirmCopyMove}
						onOpenChange={page().setMoveCopyDialogOpen}
						open={page().moveCopyDialogOpen()}
						isSubmitting={page().isMoveCopySubmitting()}
						error={page().moveCopyError()}
					/>
				);
			})()}
		</section>
	);
}
