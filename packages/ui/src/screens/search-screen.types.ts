import type { SimilarityModel } from "@solid-imager/core/search";
import type { Media } from "@solid-imager/core/media";
import type { SafeMediaSource } from "@solid-imager/core/sources";
import type {
	SearchPageFilterData,
	UseSearchPageResult,
} from "../hooks/use-search-page";
import type { SourceMediaPagePresetClient } from "../hooks/use-source-media-page";
import type { MediaGridImageLoadPolicy } from "../media/media-grid-item";

export type SearchMediaItemOptions = {
	detailHash?: string;
	imageLoadPolicy?: MediaGridImageLoadPolicy;
	isBulkSelectMode?: boolean;
	isSelected?: boolean;
	isPreviewSelected?: boolean;
	onContextMenu?: () => void;
	onOpenMediaDetail?: () => void;
	onPrepareMediaDetail?: () => void;
	onPreviewSelect?: () => void;
	onSelectGesture?: (event: MouseEvent | KeyboardEvent) => void;
	onToggleSelect?: () => void;
	priority?: boolean;
};

/** Data and actions shared by the current search workspace. */
export type SearchWorkspaceProps = {
	detailBasePath?: string;
	enableVirtualization?: boolean;
	filterData: SearchPageFilterData;
	onFindSimilar?: (media: Media, model?: SimilarityModel) => void;
	onSelectSource: (id: string) => void;
	page: UseSearchPageResult;
	presetClient: SourceMediaPagePresetClient;
	renderMediaItem: (
		media: Media,
		options?: SearchMediaItemOptions,
	) => import("@solidjs/web").JSX.Element;
	selectedSource: string | null;
	sources: SafeMediaSource[] | undefined;
	ssrGuard?: boolean;
};
