import type { SimilarityModel } from "@solid-imager/core/search";
import type { Media } from "@solid-imager/core/media";
import type { Component } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { MediaCollectionSelectionMode } from "../hooks/use-media-collection-selection";
import type {
	UploadOptions,
	UseSourceMediaPageResult,
} from "../hooks/use-source-media-page";
import type { MediaGridImageLoadPolicy } from "../media/media-grid-item";
import type { MoveCopyMediaDialogProps } from "../media/move-copy-media-dialog";

/** Presentation contract shared by source-media workspaces. */
export type SourceMediaScreenProps = {
	detailBasePath?: string;
	enableVirtualization?: boolean;
	isBulkSelectMode?: () => boolean;
	isSelected?: (mediaId: string) => boolean;
	mediaSourceName?: () => string | undefined;
	moveCopyDialogComponent: Component<
		Omit<MoveCopyMediaDialogProps, "listSources">
	>;
	onMerge?: () => void;
	onBulkAction?: () => void;
	onClearSelection?: () => void;
	onEnterBulkSelectMode?: () => void;
	onFindSimilar?: (media: Media, model?: SimilarityModel) => void;
	onOpenMediaDetail?: (media: Media, context?: Media[], hash?: string) => void;
	onPrepareMediaDetail?: (media: Media, context?: Media[]) => void;
	onRetryFilters: () => void | Promise<void>;
	onSelectAll?: () => void;
	onSelectMedia?: (mediaId: string, mode: MediaCollectionSelectionMode) => void;
	onToggleSelect?: (mediaId: string) => void;
	page: UseSourceMediaPageResult;
	renderItem: (
		media: Media,
		options: {
			detailHash?: string;
			imageLoadPolicy?: MediaGridImageLoadPolicy;
			isBulkSelectMode?: boolean;
			isPreviewSelected?: boolean;
			isSelected?: boolean;
			onContextMenu: () => void;
			onOpenMediaDetail?: () => void;
			onPrepareMediaDetail?: () => void;
			onPreviewSelect?: () => void;
			onSelectGesture?: (event: MouseEvent | KeyboardEvent) => void;
			onToggleSelect?: () => void;
			priority?: boolean;
		},
	) => JSX.Element;
	renderJobProgress?: (props: {
		jobProgress: () =>
			| import("@solid-imager/core/events").JobProgressEvent
			| null;
	}) => JSX.Element;
	renderMediaPreview?: (media: Media) => JSX.Element;
	selectedIds?: () => ReadonlySet<string>;
	selectedCount?: () => number;
	showOpenInNewTab?: boolean;
	uploadModalComponent: Component<{
		sourceId?: string;
		initialFile: File | null;
		initialFiles?: File[];
		isOpen: boolean;
		onClose: () => void;
		onUpload: (options: UploadOptions) => Promise<void>;
		pastedUrl: string | null;
	}>;
};
