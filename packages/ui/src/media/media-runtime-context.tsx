import type { TagResponse } from "@solid-imager/core/tags";
import type {
	RegionChange,
	SimilarRegionsInput,
	SimilarRegionsResult,
	QueueRegions,
	MediaRegion,
	RegionRef,
	RegionSimilarityStatus,
	RegionTarget,
	RegionSearch,
} from "@solid-imager/core/tagging";
import type { Character } from "@solid-imager/core/characters";
import type { Ip } from "@solid-imager/core/ips";
import type {
	MediaTag,
	MediaDetails,
	MediaSafe,
	UpdatePositiveMediaTags,
} from "@solid-imager/core/media";
import type { Project } from "@solid-imager/core/projects";
import type { SafeMediaSource } from "@solid-imager/core/sources";
import type {
	CcipVectorStatus,
	DetectAndCropResponse,
	OppaiOracleResponse,
	MediaCcipResponse,
	StartCcipExtractionResponse,
	TaggingResponse,
} from "@solid-imager/core/tagging";
import type { JSX } from "@solidjs/web";
import type { QueryFunctionContext } from "@tanstack/solid-query";
import { type Accessor, createContext, useContext } from "solid-js";
import type { ManagerJobHandlers } from "../hooks/batch-job-events.types";
import type { MediaActivityApi } from "./media-activity-controls";
import type { MediaGridThumbnailProps } from "./media-grid-item";
import type { TagDictionaryLookup } from "../search/tag-dictionary-browser";

type QueryOptions<TData> = {
	queryKey: readonly unknown[];
	queryFn: (context: QueryFunctionContext) => Promise<TData>;
};

export type MediaRuntimeThumbnailProps = MediaGridThumbnailProps<MediaSafe>;

export type MediaRuntimeClient = {
	jobs: {
		get: (input: {
			id: string;
		}) => Promise<import("@solid-imager/core/jobs").JobDto>;
	};
	ai: {
		listRegions: (input: { mediaId: string }) => Promise<MediaRegion[]>;
		regionSimilarityStatus: (
			input: Pick<RegionRef, "mediaId" | "id">,
		) => Promise<RegionSimilarityStatus>;
		similarRegions: (
			input: SimilarRegionsInput,
		) => Promise<SimilarRegionsResult>;
		changeRegion: (input: RegionChange) => Promise<MediaRegion[]>;
		regionTargets: (input: {
			kind: RegionTarget["kind"];
			query: string;
		}) => Promise<RegionTarget[]>;
		queueRegionTags: (input: QueueRegions) => Promise<{ jobIds: string[] }>;
		searchRegions: (
			input: RegionSearch,
		) => Promise<(MediaRegion & { mediaSourceId: string })[]>;
		renderRegion: (
			input: RegionRef & { transparent: boolean },
		) => Promise<DetectAndCropResponse["detections"][number]>;
		materializeRegion: (
			input: RegionRef & { transparent: boolean },
		) => Promise<{ mediaId: string }>;

		tag: (input: {
			mediaSourceId: string;
			mediaId: string;
		}) => Promise<TaggingResponse>;
		tagOppaiOracle: (input: {
			mediaSourceId: string;
			mediaId: string;
		}) => Promise<OppaiOracleResponse>;
		detectAndCropCharacters: (
			input:
				| { file: File; transparent?: boolean }
				| {
						mediaId: string;
						transparent?: boolean;
				  },
		) => Promise<DetectAndCropResponse>;
		ccipVectorStatus: (input: {
			mediaSourceId: string;
			mediaId: string;
		}) => Promise<CcipVectorStatus>;
		startCcipExtraction: (input: {
			mediaSourceId: string;
			mediaId: string;
			force?: boolean;
		}) => Promise<MediaCcipResponse>;
		startEmbeddingExtraction: (input: {
			mediaSourceId: string;
			mediaId: string;
			force?: boolean;
		}) => Promise<StartCcipExtractionResponse>;
	};
	characters: {
		listForMedia: (
			input: { mediaId: string },
			options?: { signal?: AbortSignal },
		) => Promise<Character[]>;
		create: (input: {
			name: string;
			description?: string;
			ipIds?: string[];
		}) => Promise<{ id: string }>;
		addToMedia: (input: {
			mediaId: string;
			characterId: string;
		}) => Promise<unknown>;
		removeFromMedia: (input: {
			mediaId: string;
			characterId: string;
		}) => Promise<unknown>;
	};
	ips: {
		listForMedia: (
			input: { mediaId: string },
			options?: { signal?: AbortSignal },
		) => Promise<Ip[]>;
		create: (input: {
			name: string;
			description?: string;
		}) => Promise<{ id: string }>;
		addToMedia: (input: { mediaId: string; ipId: string }) => Promise<unknown>;
		removeFromMedia: (input: {
			mediaId: string;
			ipId: string;
		}) => Promise<unknown>;
	};
	media: MediaActivityApi & {
		getTags: (
			input: { sourceId: string; mediaId: string },
			options?: { signal?: AbortSignal },
		) => Promise<MediaTag[]>;
		updatePositiveTags: (data: UpdatePositiveMediaTags) => Promise<unknown>;
		update: (input: {
			sourceId: string;
			mediaId: string;
			data: { description?: string | null };
		}) => Promise<unknown>;
		delete: (input: { sourceId: string; mediaId: string }) => Promise<unknown>;
		reserveUploads: (input: {
			sourceId: string;
			filenames: string[];
		}) => Promise<{ reservations: string[] }>;
	};
	projects: {
		listForMedia: (
			input: { mediaId: string },
			options?: { signal?: AbortSignal },
		) => Promise<Project[]>;
		create: (input: {
			name: string;
			description?: string;
		}) => Promise<{ id: string }>;
		addToMedia: (input: {
			mediaId: string;
			projectId: string;
		}) => Promise<unknown>;
		removeFromMedia: (input: {
			mediaId: string;
			projectId: string;
		}) => Promise<unknown>;
	};
	sources: {
		list: () => Promise<SafeMediaSource[]>;
	};
	tags: TagDictionaryLookup;
};

/** Identifies the row a delete call removed; the viewer may already show another media. */
export const GenerationRecordContext = createContext<{
	available: () => boolean;
	render: () => JSX.Element;
} | null>(null);
export type GenerationMenuRequest = {
	media: Pick<MediaDetails, "id" | "mediaSourceId">;
};

export const GenerationMenuContext = createContext<
	((request: GenerationMenuRequest) => void) | null
>(null);

export type DeletedMediaIdentity = Pick<MediaDetails, "id" | "mediaSourceId">;

export type MediaRuntimeValue = {
	client: MediaRuntimeClient;
	contentUrl: (sourceId: string, id: string, modifiedAt?: Date) => string;
	thumbnailUrl?: (sourceId: string, id: string) => string;
	renderThumbnail: (props: MediaRuntimeThumbnailProps) => JSX.Element;
	downloadMedia: (media: MediaDetails) => void | Promise<void>;
	fetchUploadBlob: (url: string) => Promise<Blob>;
	openJobs: (jobId?: string) => void;
	onAfterDeleteMedia?: (media: DeletedMediaIdentity) => void | Promise<void>;
	useBatchJobEvents: (
		activeJobId: Accessor<string | null>,
		handlers: ManagerJobHandlers,
		options?: { subscribeImmediately?: boolean },
	) => void;
	queries: {
		tagsQueryOptions: () => QueryOptions<TagResponse[]>;
		allCharactersQueryOptions: () => QueryOptions<Character[]>;
		allIpsQueryOptions: () => QueryOptions<Ip[]>;
		allProjectsQueryOptions: () => QueryOptions<Project[]>;
		projectsForMediaQueryOptions: (
			mediaSourceId: string,
			mediaId: string,
		) => QueryOptions<Project[]>;
	};
};

export const MediaRuntimeContext = createContext<MediaRuntimeValue>();

export function useMediaRuntime(): MediaRuntimeValue {
	return useContext(MediaRuntimeContext);
}
