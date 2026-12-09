import type {
	ClusteringGroupsRequest,
	ClusteringGroupsResponse,
	ClusteringMediaRequest,
	ClusteringMediaResponse,
	ClusteringReviewMedia,
	ClusteringRunSummary,
	StartCharacterClustering,
} from "@solid-imager/core/characters";

export type CharacterClusteringReviewActions = {
	startClustering?: (
		input: StartCharacterClustering,
	) => Promise<{ jobId: string }>;
	openJobs?: () => void;
	openMedia: (media: ClusteringReviewMedia) => void;
	listRuns: () => Promise<ClusteringRunSummary[]>;
	listGroups: (
		input: ClusteringGroupsRequest,
	) => Promise<ClusteringGroupsResponse>;
	listMedia: (
		input: ClusteringMediaRequest,
	) => Promise<ClusteringMediaResponse>;
	thumbnailUrl: (
		sourceId: string,
		mediaId: string,
		modifiedAt: string,
	) => string | Promise<string>;
	releaseThumbnailUrl?: (url: string) => void;
};

export type CharacterClusteringView = "groups" | "noise";
