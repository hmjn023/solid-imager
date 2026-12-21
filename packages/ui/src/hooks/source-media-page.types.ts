import type { Author } from "@solid-imager/core/authors";
import type { Character } from "@solid-imager/core/characters";
import type { JobProgressEvent } from "@solid-imager/core/events";
import type { Ip } from "@solid-imager/core/ips";
import type {
	DownloadItem,
	MediaSearchRequest,
	MediaSearchResponse,
	UploadResponse,
} from "@solid-imager/core/media";
import type { Project } from "@solid-imager/core/projects";
import type { SemanticSearchRequest } from "@solid-imager/core/search";
import type { TagResponse } from "@solid-imager/core/tags";
import type { QueryClient, useInfiniteQuery } from "@tanstack/solid-query";
import type { Accessor, Setter } from "solid-js";
import type { SourceMediaResultsQueryOptionsInput } from "../query-options";
import type { QueryUiState } from "../shared/query-state";
import type { PresetManagerClient } from "../search/search-control-panel";
import type { MediaSourceEventTransport } from "./use-media-source-events";

export type UploadOptions = {
	reservationId?: string;
	file: File;
	filename: string;
	description: string;
	sourceUrl?: string;
	overwrite: boolean;
	autoIncrement: boolean;
};

export type SourceMediaPageFilterData = {
	requestTags?: () => void;
	tags: TagResponse[] | undefined;
	projects: Project[] | undefined;
	ips: Ip[] | undefined;
	characters: Character[] | undefined;
	authors: Author[] | undefined;
};

export type SourceMediaPageQueries = {
	requestTags?: () => void;
	tags: Accessor<TagResponse[] | undefined>;
	projects: Accessor<Project[] | undefined>;
	ips: Accessor<Ip[] | undefined>;
	characters: Accessor<Character[] | undefined>;
	authors: Accessor<Author[] | undefined>;
};

export type SourceMediaPageQueryStates = {
	tags: QueryUiState<TagResponse[]>;
	projects: QueryUiState<Project[]>;
	ips: QueryUiState<Ip[]>;
	characters: QueryUiState<Character[]>;
	authors: QueryUiState<Author[]>;
};

export type SourceMediaPageActions = {
	searchSimilar?: SourceMediaResultsQueryOptionsInput["searchSimilar"];
	searchSemantic: (
		input: SemanticSearchRequest,
		signal?: AbortSignal,
	) => Promise<MediaSearchResponse>;
	searchMedia: (
		sourceId: string,
		params: MediaSearchRequest,
		signal?: AbortSignal,
	) => Promise<MediaSearchResponse>;
	uploadMedia: (
		sourceId: string,
		file: File,
		opts: Omit<UploadOptions, "file">,
	) => Promise<UploadResponse>;
	deleteMedia: (sourceId: string, mediaId: string) => Promise<unknown>;
	copyMedia: (mediaId: string, targetId: string) => Promise<unknown>;
	moveMedia: (mediaId: string, targetId: string) => Promise<unknown>;
	syncMediaItems: (sourceId: string, ids: string[]) => Promise<unknown>;
	startDownloadJobs: (
		sourceId: string,
		items: DownloadItem[],
	) => Promise<unknown>;
};

export type SourceMediaPagePresetClient = PresetManagerClient;

export type UseSourceMediaPageOptions = {
	mediaSourceId: () => string | undefined;
	queries: SourceMediaPageQueries;
	queryStates: () => SourceMediaPageQueryStates;
	actions: SourceMediaPageActions;
	queryClient: QueryClient;
	presetClient: SourceMediaPagePresetClient;
	transport: MediaSourceEventTransport;
	getSearchCondition: () => MediaSearchRequest["condition"];
	sortBy: () => MediaSearchRequest["sort"];
	sortOrder: () => "asc" | "desc";
	itemsPerPage?: number;
	onThumbnailReady?: (mediaId: string) => void;
	onViewJobs?: () => void;
	isSearchStateRestored?: Accessor<boolean>;
	commitSearchHistory?: () => void;
	historyEntryKey?: Accessor<string | undefined>;
	enableVirtualization?: boolean;
	scrollContainerSelector?: string;
};

export type UseSourceMediaPageResult = {
	mediaSourceId: () => string | undefined;
	mediaQuery: Pick<
		ReturnType<typeof useInfiniteQuery<MediaSearchResponse>>,
		"hasNextPage" | "isFetchNextPageError" | "refetch"
	>;
	mediaResults: () => MediaSearchResponse["media"];
	resultsCurrent: () => boolean;
	fetchNextPage: () => Promise<unknown>;
	isFetchingNextPage: () => boolean;
	hasData: () => boolean;
	totalCount: () => number | undefined;
	getMatchedRegionId: (mediaId: string) => string | undefined;
	contentState: () => QueryUiState<MediaSearchResponse["media"]>;
	filterData: () => SourceMediaPageFilterData;
	filterStates: () => SourceMediaPageQueryStates;
	handleSearch: () => void;
	loadMoreRef: () => HTMLDivElement | undefined;
	setLoadMoreRef: (el: HTMLDivElement) => void;
	showUploadModal: () => boolean;
	setShowUploadModal: Setter<boolean>;
	filesToUpload: Accessor<File[]>;
	setFilesToUpload: Setter<File[]>;
	fileToUpload: () => File | null;
	setFileToUpload: Setter<File | null>;
	pastedUrl: () => string | null;
	setPastedUrl: Setter<string | null>;
	deleteDialogOpen: () => boolean;
	setDeleteDialogOpen: (open: boolean) => void;
	deleteFileName: () => string | undefined;
	isDeletingMedia: () => boolean;
	deleteError: () => string | undefined;
	moveCopyDialogOpen: () => boolean;
	setMoveCopyDialogOpen: (open: boolean) => void;
	moveCopyMode: () => "copy" | "move";
	moveCopySourceId: () => string | undefined;
	isMoveCopySubmitting: () => boolean;
	moveCopyError: () => string | undefined;
	contextMenuMediaId: () => string | null;
	setContextMenuMediaId: (
		value: string | null | ((prev: string | null) => string | null),
	) => void;
	isSyncingMedia: () => boolean;
	jobProgress: () => JobProgressEvent | null;
	presetClient: SourceMediaPagePresetClient;
	handleUpload: (options: UploadOptions) => Promise<void>;
	acceptPickedFiles: (files: readonly File[]) => Promise<void>;
	openUploadWithFiles: (files: File[]) => void;
	handleDelete: (mediaId: string) => void;
	confirmDelete: () => Promise<boolean>;
	handleCopyMove: (mediaId: string, mode: "copy" | "move") => void;
	handleConfirmCopyMove: (targetSourceId: string) => Promise<void>;
	handleSyncLoadedMedia: () => Promise<void>;
	handleSyncSingleMedia: (mediaId: string) => Promise<void>;
};
