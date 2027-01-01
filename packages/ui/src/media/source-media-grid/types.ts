import type { Media } from "@solid-imager/core/media";
import type { SimilarityModel } from "@solid-imager/core/search";
import type { JSX } from "@solidjs/web";
import type { Accessor, Setter } from "solid-js";
import type { MediaCollectionSelectionMode } from "../../hooks/use-media-collection-selection";
import type { MediaGridImageLoadPolicy } from "../media-grid-item";
import type { MediaGridDensity } from "../../primitives/skeleton";
import type { QueryUiState } from "../../shared/query-state";

export type SourceMediaViewMode = "grid" | "fit" | "list";

export function isSourceMediaViewMode(
	value: string | null | undefined,
): value is SourceMediaViewMode {
	return value === "grid" || value === "fit" || value === "list";
}

export type SourceMediaGridProps = {
	detailBasePath?: string;
	density?: Accessor<MediaGridDensity>;
	getSourceName?: (mediaSourceId: string) => string | undefined;
	itemAspectRatio?: number;
	scrollMode?: "element" | "window";
	mediaResults: Accessor<Media[]>;
	mediaSourceId: Accessor<string | undefined>;
	state: Accessor<QueryUiState<Media[]>>;
	isFetchingNextPage: boolean;
	isFetchNextPageError?: boolean;
	onRetry?: () => void | Promise<void>;
	contextMenuMediaId?: Accessor<string | null>;
	setContextMenuMediaId?: Setter<string | null>;
	onDelete?: (mediaId: string) => void;
	onCopyMove?: (mediaId: string, mode: "copy" | "move") => void;
	onSyncSingleMedia?: (mediaId: string) => void;
	onFindSimilar?: (media: Media, model?: SimilarityModel) => void;
	onToggleSelect?: (mediaId: string) => void;
	isBulkSelectMode?: () => boolean;
	isSelected?: (mediaId: string) => boolean;
	onMerge?: () => void;
	onBulkAction?: () => void;
	onClearSelection?: () => void;
	selectedCount?: () => number;
	setLoadMoreRef: (el: HTMLDivElement) => void;
	/** Whether there are more pages to load. */
	hasNextPage?: boolean;
	/** Called when virtual scroll reaches near the end. */
	onLoadMore?: () => void;
	/** Select a media item for the wide collection inspector. */
	onPreviewSelect?: (media: Media) => void;
	/** Applies plain, additive, and range selection gestures. */
	onSelectMedia?: (mediaId: string, mode: MediaCollectionSelectionMode) => void;
	previewSelectedMediaId?: Accessor<string | null>;
	/** Render a single media grid item. */
	renderItem: (
		media: Media,
		options: {
			detailHash?: string;
			imageLoadPolicy?: MediaGridImageLoadPolicy;
			onContextMenu: () => void;
			onOpenMediaDetail?: () => void;
			priority?: boolean;
			isBulkSelectMode?: boolean;
			isSelected?: boolean;
			onPreviewSelect?: () => void;
			onSelectGesture?: (event: MouseEvent | KeyboardEvent) => void;
			onToggleSelect?: () => void;
			onPrepareMediaDetail?: () => void;
			isPreviewSelected?: boolean;
		},
	) => JSX.Element;
	/** Optional compact thumbnail renderer for List View rows. */
	renderListThumbnail?: (media: Media) => JSX.Element;
	/** Enable virtualization for large lists. Default: false. */
	enableVirtualization?: boolean;
	/** Disable right-click context menu. Default: false. */
	disableContextMenu?: boolean;
	/** Show result count above grid. Default: true. */
	showResultCount?: boolean;
	/** Show empty state message. Default: true. */
	showEmptyState?: boolean;
	emptyState?: JSX.Element;
	onClearSearch?: () => void;
	/** Show the actions that open details or the original in a new tab. Default: true. */
	showOpenInNewTab?: boolean;
	/** Total result count. If omitted, uses mediaResults().length (may not reflect total). */
	totalCount?: number;
	/** Screen-specific copy for the initial error state. */
	errorTitle?: string;
	/** Optional collection presentation mode. */
	viewMode?: Accessor<SourceMediaViewMode>;
	/** Optional hash fragment (e.g. `region-<id>`) for matching detail links. */
	getDetailHash?: (mediaId: string) => string | undefined;
	/** Opens the media detail route from list rows. */
	onOpenMediaDetail?: (media: Media) => void;
	/** Saves the current collection context before a direct card navigation. */
	onPrepareMediaDetail?: (media: Media) => void;
};
