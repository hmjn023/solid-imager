import { useImageMerge, type MergeOperations } from "../media/use-image-merge";
import { useRenderedSearchState } from "../search/search-initial-state";
import { t } from "@solid-imager/i18n";
import type { Media } from "@solid-imager/core/media";
import {
	createEffect,
	createMemo,
	lazy,
	Loading,
	createSignal,
	onSettled,
	Show,
	untrack,
	useContext,
} from "solid-js";
import {
	EmptyState,
	FilterErrorBanner,
	QueryStatus,
} from "../primitives/async-state";
import { Button } from "../primitives/button";
import type { SearchWorkspaceController } from "../hooks/use-search-workspace";
import type {
	RelationTarget,
	RelationSelection,
} from "../media/bulk-relations";
import { RelationSelectionBar } from "../media/bulk-relation-dialog";
import {
	useMediaCollectionSelection,
	type MediaCollectionSelectionMode,
} from "../hooks/use-media-collection-selection";
import type { SearchSourceSelectController } from "../search/search-source-select";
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
import { AddSourceContext } from "../workspace/add-source-context";
import { CollectionBulkActions } from "../workspace/collection-bulk-actions";
import {
	CollectionInspector,
	createCollectionInspector,
} from "../workspace/collection-inspector";
import { Database, Library, Plus } from "../workspace/icons";
import { SearchToolbar } from "../workspace/search-toolbar";
import type { SearchWorkspaceProps } from "./search-screen.types";
import type { SearchBulkOperations } from "./search-action-dialogs";

const SearchActionDialogs = lazy(async () => ({
	default: (await import("./search-action-dialogs")).SearchActionDialogs,
}));

export {
	createSearchSourceSelectController,
	type SearchSourceSelectController,
} from "../search/search-source-select";

type SearchWorkspaceComponentProps = Pick<
	SearchScreenProps,
	| "relationTarget"
	| "returnToManager"
	| "detailBasePath"
	| "onOpenMediaDetail"
	| "onPrepareMediaDetail"
	| "presetClient"
	| "renderMediaItem"
	| "renderMediaPreview"
	| "sourceSelectController"
> & {
	controller: SearchWorkspaceController;
	operations: SearchBulkOperations;
	mergeOperations: MergeOperations;
};

/** Connects the shared controller to the collection screen and its dialogs. */
export function SearchWorkspace(props: SearchWorkspaceComponentProps) {
	const { page, actions } = props.controller;
	const merge = useImageMerge({
		media: page.searchResults,
		selected: actions.selection.selectedIds,
		operations: props.mergeOperations,
		listSources: props.operations.listSources,
		onSaved: () => {
			actions.clearSelection();
			page.refreshSearchResults();
		},
		onOpen: props.onOpenMediaDetail,
	});
	// Keep dialogs mounted after the first use for close animations and focus restoration.
	const dialogsRequested = createMemo(
		(previous?: boolean) =>
			previous ||
			actions.isDeleteDialogOpen() ||
			actions.isMoveCopyDialogOpen() ||
			actions.isBulkActionOpen(),
	);
	return (
		<>
			{merge.dialog()}
			<SearchScreen
				relationTarget={props.relationTarget}
				returnToManager={props.returnToManager}
				onMerge={merge.action()}
				enableVirtualization
				ssrGuard
				page={page}
				filterData={page.filterData}
				sources={page.sources()}
				selectedSource={props.controller.selectedSource()}
				onSelectSource={props.controller.selectSource}
				sourceSelectController={props.sourceSelectController}
				onFindSimilar={props.controller.findSimilar}
				isBulkSelectMode={actions.isBulkSelectMode}
				isSelected={actions.selection.isSelected}
				selectedIds={actions.selection.selectedIds}
				selectedCount={() => actions.selection.selectedIds().size}
				onBulkAction={() => actions.changeBulkActionOpen(true)}
				onClearSelection={actions.clearSelection}
				onEnterBulkSelectMode={actions.enterBulkSelection}
				onCopyMove={actions.openCopyMove}
				onDelete={actions.openDelete}
				onSelectAll={actions.selectAll}
				onSelectMedia={actions.selectMedia}
				onToggleSelect={(id) => actions.selectMedia(id, "toggle")}
				detailBasePath={props.detailBasePath}
				onOpenMediaDetail={props.onOpenMediaDetail}
				onPrepareMediaDetail={props.onPrepareMediaDetail}
				presetClient={props.presetClient}
				renderMediaItem={props.renderMediaItem}
				renderMediaPreview={props.renderMediaPreview}
			/>
			<Show when={dialogsRequested()}>
				<Loading>
					<SearchActionDialogs
						actions={actions}
						operations={props.operations}
					/>
				</Loading>
			</Show>
		</>
	);
}

export type SearchScreenProps = SearchWorkspaceProps & {
	relationTarget?: RelationSelection;
	returnToManager?: (target: RelationTarget) => void;
	sourceSelectController?: SearchSourceSelectController;
	isBulkSelectMode?: () => boolean;
	isSelected?: (mediaId: string) => boolean;
	onMerge?: () => void;
	onBulkAction?: () => void;
	onClearSelection?: () => void;
	onCopyMove?: (mediaId: string, mode: "copy" | "move") => void;
	onDelete?: (mediaId: string) => void;
	onEnterBulkSelectMode?: () => void;
	onOpenMediaDetail?: (media: Media, context?: Media[], hash?: string) => void;
	onPrepareMediaDetail?: (media: Media, context?: Media[]) => void;
	onSelectAll?: () => void;
	onSelectMedia?: (mediaId: string, mode: MediaCollectionSelectionMode) => void;
	onToggleSelect?: (mediaId: string) => void;
	onVisibleMediaIdsChange?: (mediaIds: readonly string[]) => void;
	renderMediaPreview?: (media: Media) => import("@solidjs/web").JSX.Element;
	selectedIds?: () => ReadonlySet<string>;
	selectedCount?: () => number;
};

export function SearchScreen(props: SearchScreenProps) {
	const searchState = useRenderedSearchState();
	const addSource = useContext(AddSourceContext) ?? undefined;
	const [isMounted, setIsMounted] = createSignal(false);
	const [viewMode, setViewMode] = createSignal<SourceMediaViewMode>("grid");
	const [gridDensity, setGridDensity] =
		createSignal<MediaGridDensity>("default");
	const page = () => props.page;
	const [locked, setLocked] = createSignal(false);
	const picking = () => Boolean(props.relationTarget);
	// A tag edit needs the source even when a new filter hides selected media.
	const pickedSources = new Map<string, string>();
	function rememberSources() {
		if (props.relationTarget?.kind !== "tags") return;
		for (const item of page().searchResults())
			pickedSources.set(item.id, item.mediaSourceId);
	}
	function selectMedia(id: string, mode: MediaCollectionSelectionMode) {
		if (locked()) return;
		rememberSources();
		picked.select(id, mode);
	}
	const picked = useMediaCollectionSelection(
		() =>
			picking()
				? page()
						.searchResults()
						.map((item) => item.id)
				: [],
		{ hiddenSelectionPolicy: "preserve" },
	);
	createEffect(
		createMemo(() => props.relationTarget?.id),
		() => {
			pickedSources.clear();
			// Reset only when the target changes, independent of the current selection.
			untrack(picked.clear);
			setLocked(false);
		},
		{ defer: true },
	);
	const inspector = createCollectionInspector({
		enabled: () => !picking() && Boolean(props.renderMediaPreview),
		media: () => page().searchResults(),
		phase: () => page().contentState().phase,
	});
	const filterStates = () => [
		page().filterStates.tags(),
		page().filterStates.sources(),
		page().filterStates.projects(),
		page().filterStates.ips(),
		page().filterStates.characters(),
		page().filterStates.authors(),
	];
	const hasFilterError = () =>
		filterStates().some(
			(state) => state.phase === "error" || state.phase === "offline",
		);
	const hasOfflineStatus = () => {
		const state = page().contentState();
		return state.fetchState === "paused" && state.data !== undefined;
	};
	const sourceName = () =>
		props.sources?.find((source) => source.id === props.selectedSource)?.name ??
		t("searchScreen.allMedia");
	const canRenderContent = () =>
		!props.ssrGuard || isMounted() || page().hasData();
	const noSources = () => {
		const state = page().filterStates.sources();
		return (
			state.phase === "empty" && state.fetchState === "idle" && !state.error
		);
	};
	const isUnfiltered = () =>
		page().resultsCurrent() &&
		!props.selectedSource &&
		!hasSearchConditions(searchState());
	const clearSearch = () => {
		clearPresetFilters();
		page().handleSearch();
	};
	const previewSourceName = () =>
		props.sources?.find(
			(source) => source.id === inspector.media()?.mediaSourceId,
		)?.name;
	const matchedRegionHash = (mediaId: string) => {
		const regionId = page().getMatchedRegionId(mediaId);
		return regionId ? `region-${regionId}` : undefined;
	};
	const openMediaDetail = (media: Media) =>
		props.onOpenMediaDetail?.(
			media,
			page().searchResults(),
			matchedRegionHash(media.id),
		);
	const updateViewMode = (mode: SourceMediaViewMode) => {
		setViewMode(mode);
		try {
			localStorage.setItem(UI_STORAGE_KEYS.searchViewMode, mode);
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
	createEffect(
		() =>
			props.onVisibleMediaIdsChange
				? {
						notify: props.onVisibleMediaIdsChange,
						ids: page()
							.searchResults()
							.map((media) => media.id),
					}
				: undefined,
		(result) => {
			result?.notify(result.ids);
		},
	);

	onSettled(() => {
		setIsMounted(true);
		try {
			const storedMode = readUiStorageValue(
				localStorage,
				UI_STORAGE_KEYS.searchViewMode,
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
		<section class="flex h-full min-h-0 min-w-0 flex-col bg-background">
			<SearchToolbar
				bulkSelection={
					!picking() &&
					props.onEnterBulkSelectMode &&
					page().searchResults().length > 0
						? {
								active: props.isBulkSelectMode?.() ?? false,
								onEnter: props.onEnterBulkSelectMode,
								onClear: props.onClearSelection,
							}
						: undefined
				}
				context="global"
				filterData={props.filterData}
				inspectorToggle={
					inspector.canToggle()
						? { isOpen: inspector.isOpen(), onToggle: inspector.toggle }
						: undefined
				}
				itemCount={page().totalCount()}
				isUpdating={page().contentState().fetchState === "background-fetching"}
				onSearch={page().handleSearch}
				onSelectSource={props.onSelectSource}
				presetClient={props.presetClient}
				selectedSource={props.selectedSource ?? undefined}
				sourceName={sourceName()}
				sourceSelectController={props.sourceSelectController}
				sources={props.sources}
				updatingLabel={t("searchScreen.updatingSearchResults")}
				gridDensity={gridDensity()}
				onGridDensityChange={updateGridDensity}
				onViewModeChange={updateViewMode}
				viewMode={viewMode()}
			/>
			<Show when={hasFilterError() || hasOfflineStatus()}>
				<div class="shrink-0 px-3 pt-3 sm:px-4">
					<Show when={hasFilterError()}>
						<FilterErrorBanner
							class="mb-2"
							message={t(
								"searchScreen.someSearchFiltersCouldNotBeLoadedYouCan",
							)}
							onRetry={page().retryFilters}
						/>
					</Show>
					<Show when={hasOfflineStatus()}>
						<QueryStatus
							fetchState={page().contentState().fetchState}
							hasData={page().contentState().data !== undefined}
							hideWhenIdle
							offlineLabel={t("searchScreen.offlineShowingSavedSearchResults")}
							updatingLabel={t("searchScreen.updatingSearchResults")}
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
					data-media-scroll="search"
				>
					<Show
						fallback={
							<LoadingRegion label={t("searchScreen.loadingSearchResults")}>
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
						when={canRenderContent()}
					>
						<SourceMediaGrid
							density={gridDensity}
							detailBasePath={props.detailBasePath}
							getSourceName={(mediaSourceId) =>
								props.sources?.find((source) => source.id === mediaSourceId)
									?.name
							}
							emptyState={
								isUnfiltered() ? (
									<Show
										when={noSources()}
										fallback={
											<EmptyState
												description={t("searchScreen.openSourceToAddMedia")}
												icon={<Library size={20} />}
												title={t("searchScreen.libraryIsEmpty")}
											/>
										}
									>
										<EmptyState
											description={t("searchScreen.addSourceToLibrary")}
											icon={<Database size={20} />}
											title={t("sourceList.noSourcesYet")}
										>
											<Show when={addSource}>
												<Button onClick={addSource}>
													<Plus size={16} />
													{t("actions.addSource")}
												</Button>
											</Show>
										</EmptyState>
									</Show>
								) : undefined
							}
							enableVirtualization={props.enableVirtualization}
							errorTitle={t("searchScreen.couldNotLoadSearchResults")}
							hasNextPage={page().searchResultQuery().hasNextPage}
							isFetchingNextPage={page().isFetchingNextPage()}
							isFetchNextPageError={
								page().searchResultQuery().isFetchNextPageError
							}
							itemAspectRatio={4 / 3}
							disableContextMenu={picking()}
							isBulkSelectMode={() =>
								picking() || Boolean(props.isBulkSelectMode?.())
							}
							isSelected={picking() ? picked.isSelected : props.isSelected}
							mediaResults={page().searchResults}
							mediaSourceId={() => undefined}
							onMerge={props.onMerge}
							onBulkAction={props.onBulkAction}
							onClearSelection={props.onClearSelection}
							onClearSearch={
								page().resultsCurrent() && hasSearchConditions(searchState())
									? clearSearch
									: undefined
							}
							onCopyMove={props.onCopyMove}
							onDelete={picking() ? undefined : props.onDelete}
							onFindSimilar={props.onFindSimilar}
							getDetailHash={matchedRegionHash}
							onOpenMediaDetail={
								props.onOpenMediaDetail ? openMediaDetail : undefined
							}
							onPrepareMediaDetail={(media) =>
								props.onPrepareMediaDetail?.(media, page().searchResults())
							}
							onLoadMore={() => {
								void page().fetchNextPage();
							}}
							onRetry={async () => {
								await page().searchResultQuery().refetch();
							}}
							onSelectMedia={picking() ? selectMedia : props.onSelectMedia}
							onToggleSelect={
								picking()
									? (id) => selectMedia(id, "toggle")
									: props.onToggleSelect
							}
							selectedCount={
								picking()
									? () => picked.selectedIds().size
									: props.selectedCount
							}
							onPreviewSelect={inspector.previewSelection()}
							previewSelectedMediaId={inspector.previewId}
							renderItem={(media, options) =>
								props.renderMediaItem(media, options)
							}
							renderListThumbnail={props.renderMediaPreview}
							setLoadMoreRef={page().setLoadMoreRef}
							showEmptyState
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
							sourceName={previewSourceName()}
						/>
					)}
				</Show>
			</div>
			<CollectionBulkActions
				active={!picking() && Boolean(props.isBulkSelectMode?.())}
				media={page().searchResults}
				selectedIds={props.selectedIds}
				loadedCount={page().searchResults().length}
				selectedCount={props.selectedCount?.() ?? 0}
				onSelectAll={props.onSelectAll}
				onMerge={props.onMerge}
				onBulkAction={props.onBulkAction}
				onClearSelection={props.onClearSelection}
				testId="search-bulk-actions-bar"
			/>
			<Show when={props.relationTarget}>
				{(target) => (
					<RelationSelectionBar
						sources={pickedSources}
						target={target()}
						ids={picked.selectedIds()}
						visibleCount={page().searchResults().length}
						allSelected={page()
							.searchResults()
							.every((item) => picked.isSelected(item.id))}
						onSelectAll={() => {
							rememberSources();
							picked.selectAll();
						}}
						onClear={picked.clear}
						onReturn={() => props.returnToManager?.(target())}
						onLock={setLocked}
					/>
				)}
			</Show>
		</section>
	);
}
