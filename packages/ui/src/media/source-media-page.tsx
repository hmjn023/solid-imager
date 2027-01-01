import type { SafeMediaSource } from "@solid-imager/core/sources";
import { sourceMediaQueryKeys } from "../query-options";
import { useImageMerge } from "./use-image-merge";
import type { Character } from "@solid-imager/core/characters";
import type { Ip } from "@solid-imager/core/ips";
import type { Author } from "@solid-imager/core/authors";
import type { Media, MediaSearchRequest } from "@solid-imager/core/media";
import type { Project } from "@solid-imager/core/projects";
import type { SimilarityModel } from "@solid-imager/core/search";
import type { TagResponse } from "@solid-imager/core/tags";
import {
	useQuery,
	useQueryClient,
	type QueryOptions,
} from "@tanstack/solid-query";
import { type Accessor, createSignal } from "solid-js";
import type { JSX } from "@solidjs/web";
import { isServer } from "@solidjs/web";
import type { MediaCollectionSelectionMode } from "../hooks/use-media-collection-selection";
import type { MediaSourceEventTransport } from "../hooks/use-media-source-events";
import { useSearchHistoryPersistence } from "../hooks/use-search-history-persistence";
import {
	type SourceMediaPageActions,
	type SourceMediaPagePresetClient,
	useSourceMediaPage,
} from "../hooks/use-source-media-page";
import { toQueryUiState } from "../shared/query-state";
import { SourceMediaScreen } from "../screens/source-media-screen";
import type { SourceMediaScreenProps } from "../screens/source-media-screen.types";
import type { SearchHistoryClient } from "../search/search-history-client";

type QueryOptionFactory<TData> = () => QueryOptions<TData> & {
	initialData?: undefined;
};

function clientOnlyQueryOptions<TData>(factory: QueryOptionFactory<TData>) {
	return () => ({
		...factory(),
		enabled: !isServer,
	});
}

export type SourceMediaPageProps = {
	detailBasePath?: string;
	mediaSourceId: Accessor<string>;
	mediaSourceName?: Accessor<string | undefined>;
	transport: MediaSourceEventTransport;
	presetClient: SourceMediaPagePresetClient;
	actions: SourceMediaPageActions;
	getSearchCondition: () => MediaSearchRequest["condition"];
	sortBy: () => MediaSearchRequest["sort"];
	sortOrder: () => "asc" | "desc";
	onThumbnailReady?: (mediaId: string) => void;
	tagsQueryOptions: QueryOptionFactory<TagResponse[]>;
	projectsQueryOptions: QueryOptionFactory<Project[]>;
	ipsQueryOptions: QueryOptionFactory<Ip[]>;
	charactersQueryOptions: QueryOptionFactory<Character[]>;
	authorsQueryOptions: QueryOptionFactory<Author[]>;
	enableVirtualization?: boolean;
	moveCopyDialogComponent: SourceMediaScreenProps["moveCopyDialogComponent"];
	uploadModalComponent: SourceMediaScreenProps["uploadModalComponent"];
	renderItem: SourceMediaScreenProps["renderItem"];
	renderMediaPreview?: SourceMediaScreenProps["renderMediaPreview"];
	onOpenMediaDetail?: SourceMediaScreenProps["onOpenMediaDetail"];
	onPrepareMediaDetail?: SourceMediaScreenProps["onPrepareMediaDetail"];
	onFindSimilar?: (media: Media, model?: SimilarityModel) => void;
	showOpenInNewTab?: boolean;
	onToggleSelect?: (mediaId: string) => void;
	onSelectAll?: () => void;
	onSelectMedia?: (mediaId: string, mode: MediaCollectionSelectionMode) => void;
	onVisibleMediaIdsChange?: (mediaIds: readonly string[]) => void;
	isBulkSelectMode?: () => boolean;
	isSelected?: (mediaId: string) => boolean;
	selectedIds?: Accessor<ReadonlySet<string>>;
	listSources: () => Promise<SafeMediaSource[]>;
	onBulkAction?: () => void;
	onClearSelection?: () => void;
	selectedCount?: () => number;
	onEnterBulkSelectMode?: () => void;
	searchHistoryClient: SearchHistoryClient;
	scrollContainerSelector?: string;
};

export function SourceMediaPage(props: SourceMediaPageProps): JSX.Element {
	const queryClient = useQueryClient();
	const searchHistory = useSearchHistoryPersistence(props.mediaSourceId, {
		client: props.searchHistoryClient,
	});
	const isSearchStateRestored = searchHistory.isRestored;

	const [tagsRequested, setTagsRequested] = createSignal(false);
	const tags = useQuery<TagResponse[]>(() => ({
		...props.tagsQueryOptions(),
		enabled: !isServer && tagsRequested(),
	}));
	const allProjects = useQuery<Project[]>(
		clientOnlyQueryOptions(props.projectsQueryOptions),
	);
	const allIps = useQuery<Ip[]>(clientOnlyQueryOptions(props.ipsQueryOptions));
	const allCharacters = useQuery<Character[]>(
		clientOnlyQueryOptions(props.charactersQueryOptions),
	);
	const allAuthors = useQuery<Author[]>(
		clientOnlyQueryOptions(props.authorsQueryOptions),
	);

	const page = useSourceMediaPage({
		mediaSourceId: props.mediaSourceId,
		queries: {
			requestTags: () => setTagsRequested(true),
			tags: () => readQueryData(tags),
			projects: () => readQueryData(allProjects),
			ips: () => readQueryData(allIps),
			characters: () => readQueryData(allCharacters),
			authors: () => readQueryData(allAuthors),
		},
		queryStates: () => ({
			tags: toQueryUiState(tags, {
				isEmpty: (data) => data.length === 0,
			}),
			projects: toQueryUiState(allProjects, {
				isEmpty: (data) => data.length === 0,
			}),
			ips: toQueryUiState(allIps, {
				isEmpty: (data) => data.length === 0,
			}),
			characters: toQueryUiState(allCharacters, {
				isEmpty: (data) => data.length === 0,
			}),
			authors: toQueryUiState(allAuthors, {
				isEmpty: (data) => data.length === 0,
			}),
		}),
		actions: props.actions,
		queryClient,
		presetClient: props.presetClient,
		get transport() {
			return props.transport;
		},
		getSearchCondition: props.getSearchCondition,
		sortBy: props.sortBy,
		sortOrder: props.sortOrder,
		onThumbnailReady: props.onThumbnailReady,
		isSearchStateRestored,
		commitSearchHistory: searchHistory.commitNow,
		enableVirtualization: props.enableVirtualization,
		get scrollContainerSelector() {
			return props.scrollContainerSelector;
		},
		historyEntryKey: searchHistory.historyEntryKey,
	});

	createEffect(
		() =>
			props.onVisibleMediaIdsChange
				? {
						notify: props.onVisibleMediaIdsChange,
						ids: page.mediaResults().map((media) => media.id),
					}
				: undefined,
		(result) => {
			result?.notify(result.ids);
		},
	);

	const merge = useImageMerge({
		media: page.mediaResults,
		selected: () => props.selectedIds?.(),
		operations: props.actions,
		listSources: props.listSources,
		onSaved: (sourceId) => {
			props.onClearSelection?.();
			void queryClient.invalidateQueries({
				queryKey: sourceMediaQueryKeys.forSource(sourceId),
			});
		},
		onOpen: props.onOpenMediaDetail,
	});
	return (
		<>
			{merge.dialog()}
			<SourceMediaScreen
				onMerge={merge.action()}
				detailBasePath={props.detailBasePath}
				enableVirtualization={props.enableVirtualization}
				mediaSourceName={props.mediaSourceName}
				onRetryFilters={async () => {
					await Promise.all([
						tagsRequested() && tags.refetch(),
						allProjects.refetch(),
						allIps.refetch(),
						allCharacters.refetch(),
						allAuthors.refetch(),
					]);
				}}
				page={page}
				renderItem={props.renderItem}
				onOpenMediaDetail={props.onOpenMediaDetail}
				onPrepareMediaDetail={props.onPrepareMediaDetail}
				onFindSimilar={props.onFindSimilar}
				renderMediaPreview={props.renderMediaPreview}
				moveCopyDialogComponent={props.moveCopyDialogComponent}
				uploadModalComponent={props.uploadModalComponent}
				showOpenInNewTab={props.showOpenInNewTab}
				onToggleSelect={props.onToggleSelect}
				onSelectAll={props.onSelectAll}
				onSelectMedia={props.onSelectMedia}
				isBulkSelectMode={props.isBulkSelectMode}
				isSelected={props.isSelected}
				onBulkAction={props.onBulkAction}
				onClearSelection={props.onClearSelection}
				selectedIds={props.selectedIds}
				selectedCount={props.selectedCount}
				onEnterBulkSelectMode={props.onEnterBulkSelectMode}
			/>
		</>
	);
}

import { createEffect } from "solid-js";

import { readQueryData } from "../shared/query-state";
