import type {
	Author,
	AuthorAccountVerification,
	AuthorMediaListInput,
	AuthorMediaPage,
	BeginAuthorAccountVerificationInput,
	CorrectMediaAuthorsInput,
	MergeAuthorsInput,
	NewAuthor,
} from "@solid-imager/core/authors";
import type {
	ClusteringGroupsRequest,
	ClusteringGroupsResponse,
	ClusteringMediaRequest,
	ClusteringMediaResponse,
	ClusteringReviewMedia,
	ClusteringRunSummary,
	StartCharacterClustering,
} from "@solid-imager/core/characters";
import { mediaThumbnailPath } from "@solid-imager/core/http";
import type { JobDto } from "@solid-imager/core/jobs";
import type {
	EntityCover,
	EntityCoverRequest,
	DuplicateGroup,
} from "@solid-imager/core/media";
import { t } from "@solid-imager/i18n";
import type { QueryClient } from "@tanstack/solid-query";
import { jobsQueryKeys } from "../query-options/jobs-query";
import type { AuthorManagementActions } from "../screens/manager/authors.types";
import type { CharacterClusteringReviewActions } from "../screens/manager/character-clustering";
import type { TagDictionaryActions } from "../screens/manager/tag-dictionary";
import type {
	DuplicateToolActions,
	ManagerTransferActions,
	ManagerTransferFormat,
} from "../screens/manager/types";
import { toast } from "../primitives/toast";
import { triggerBlobDownload } from "../utils/browser-download";
import type { JobEventStreamFactory } from "./use-batch-job-events";
import type {
	ManagerFormData,
	ManagerPageMutationActions,
	StartBatchJobResult,
	StartBatchTaggingResult,
} from "./use-manager-page";

const JOB_SUBMISSION_TOAST_DURATION_MS = 7000;

export type ManagerOrpcClient = {
	ai: {
		scanBatchTaggingTargets: (input: {
			force: boolean;
			mediaSourceId?: string;
		}) => Promise<{ count: number }>;
		startBatchTagging: (input: {
			force: boolean;
			mediaSourceId?: string;
		}) => Promise<StartBatchTaggingResult>;
		scanBatchCcipTargets: (input: {
			force: boolean;
			mediaSourceId?: string;
		}) => Promise<{ count: number }>;
		startBatchCcipExtraction: (input: {
			force: boolean;
			mediaSourceId?: string;
		}) => Promise<StartBatchTaggingResult>;
		scanBatchEmbeddingTargets: (input: {
			force: boolean;
			mediaSourceId?: string;
		}) => Promise<{ count: number }>;
		startBatchEmbeddingExtraction: (input: {
			force: boolean;
			mediaSourceId?: string;
		}) => Promise<StartBatchTaggingResult>;
	};
	authors: {
		beginAccountVerification: (
			input: BeginAuthorAccountVerificationInput,
		) => Promise<AuthorAccountVerification>;
		getAccountVerification: (input: {
			verificationId: string;
		}) => Promise<AuthorAccountVerification>;
		confirmAccountVerification: (input: {
			verificationId: string;
		}) => Promise<Author>;
		list: () => Promise<Author[]>;
		create: (input: NewAuthor) => Promise<Author>;
		updateName: (input: { id: string; name: string }) => Promise<Author>;
		listMedia: (input: AuthorMediaListInput) => Promise<AuthorMediaPage>;
		correctMedia: (
			input: CorrectMediaAuthorsInput,
		) => Promise<{ changedCount: number }>;
		merge: (input: MergeAuthorsInput) => Promise<{ changedCount: number }>;
	};
	characters: {
		create: (input: {
			name: string;
			description?: string;
			ipIds?: string[];
		}) => Promise<unknown>;
		update: (input: {
			id: string;
			data: { name?: string; description?: string; ipIds?: string[] };
		}) => Promise<unknown>;
		delete: (input: { id: string }) => Promise<unknown>;
		startClustering: (
			input: StartCharacterClustering,
		) => Promise<{ jobId: string }>;
		clusteringRuns: () => Promise<ClusteringRunSummary[]>;
		clusteringGroups: (
			input: ClusteringGroupsRequest,
		) => Promise<ClusteringGroupsResponse>;
		clusteringMedia: (
			input: ClusteringMediaRequest,
		) => Promise<ClusteringMediaResponse>;
	};
	ips: {
		create: (input: { name: string; description?: string }) => Promise<unknown>;
		update: (input: {
			id: string;
			data: { name?: string; description?: string };
		}) => Promise<unknown>;
		delete: (input: { id: string }) => Promise<unknown>;
	};
	jobs: {
		activeBatches: (input: Record<string, never>) => Promise<JobDto[]>;
		get: (input: { id: string }) => Promise<JobDto>;
		events: (
			input: undefined,
			options?: { signal?: AbortSignal },
		) => ReturnType<JobEventStreamFactory>;
	};
	media: {
		entityCovers: (input: EntityCoverRequest) => Promise<EntityCover[]>;
		findDuplicates: (input?: {
			mediaSourceId?: string;
		}) => Promise<{ groups: DuplicateGroup[] }>;
		bulkDelete: (input: {
			mediaSourceId: string;
			mediaIds: string[];
		}) => Promise<unknown>;
	};
	projects: {
		create: (input: { name: string; description?: string }) => Promise<unknown>;
		update: (input: {
			id: string;
			data: { name?: string; description?: string };
		}) => Promise<unknown>;
		delete: (input: { id: string }) => Promise<unknown>;
	};
	sources: {
		enqueueExport: (input: {
			id: string;
			mode: ManagerTransferFormat;
			includeImages?: boolean;
		}) => Promise<{ id: string }>;
		enqueueImport: (input: {
			id: string;
			mode: ManagerTransferFormat;
			file: File;
		}) => Promise<{ id: string }>;
	};
	tags: Pick<
		TagDictionaryActions,
		| "dictionarySearch"
		| "dictionaryDetail"
		| "dictionaryStatus"
		| "dictionaryRefresh"
		| "dictionaryLegacy"
		| "dictionaryMigrate"
	> & {
		create: (input: { name: string; description: string }) => Promise<unknown>;
		update: (input: {
			id: string;
			data: { name: string; description: string };
		}) => Promise<unknown>;
		delete: (input: { id: string }) => Promise<unknown>;
	};
	thumbnails: {
		generate: (input: {
			sourceId: string;
			missingOnly: boolean;
			size: 256 | 512;
		}) => Promise<StartBatchJobResult>;
	};
};

export function createManagerPageActions(
	client: ManagerOrpcClient,
): ManagerPageMutationActions {
	return {
		getActiveBatches: () => client.jobs.activeBatches({}),
		getJob: (jobId: string) => client.jobs.get({ id: jobId }),
		createProject: (data: ManagerFormData) => client.projects.create(data),
		updateProject: (id: string, data: Partial<ManagerFormData>) =>
			client.projects.update({ id, data }),
		deleteProject: (id: string) => client.projects.delete({ id }),
		createTag: ({ name, description }) =>
			client.tags.create({ name: name.trim(), description }),
		updateTag: (id, { name, description }) =>
			client.tags.update({ id, data: { name: name.trim(), description } }),
		deleteTag: (id) => client.tags.delete({ id }),
		createIp: (data: ManagerFormData) => client.ips.create(data),
		updateIp: (id: string, data: Partial<ManagerFormData>) =>
			client.ips.update({ id, data }),
		deleteIp: (id: string) => client.ips.delete({ id }),
		createCharacter: (data: ManagerFormData) => client.characters.create(data),
		updateCharacter: (id: string, data: Partial<ManagerFormData>) =>
			client.characters.update({ id, data }),
		deleteCharacter: (id: string) => client.characters.delete({ id }),
		scanBatchTaggingTargets: (input) =>
			client.ai.scanBatchTaggingTargets(input),
		startBatchTagging: (input) => client.ai.startBatchTagging(input),
		scanBatchCcipTargets: (input) => client.ai.scanBatchCcipTargets(input),
		startBatchCcipExtraction: (input) =>
			client.ai.startBatchCcipExtraction(input),
		scanBatchEmbeddingTargets: (input) =>
			client.ai.scanBatchEmbeddingTargets(input),
		startBatchEmbeddingExtraction: (input) =>
			client.ai.startBatchEmbeddingExtraction(input),
		findDuplicateMedia: (mediaSourceId?: string) =>
			client.media.findDuplicates(
				mediaSourceId ? { mediaSourceId } : undefined,
			),
		bulkDeleteMedia: (sourceId: string, mediaIds: string[]) =>
			client.media.bulkDelete({ mediaSourceId: sourceId, mediaIds }),
		startThumbnailWarmup: (input) =>
			client.thumbnails.generate({
				sourceId: input.mediaSourceId,
				missingOnly: input.missingOnly,
				size: input.size,
			}),
	};
}

export type CreateManagerScreenBindingsOptions = {
	client: ManagerOrpcClient;
	queryClient: QueryClient;
	openJobs: (jobId?: string) => void;
	openMedia: (mediaSourceId: string, mediaId: string) => void;
	downloadArtifact: (jobId: string) => Promise<Blob>;
	resolveThumbnailUrl?: (path: string) => string | Promise<string>;
	releaseThumbnailUrl?: (url: string) => void;
	accountVerificationEnabled?: boolean;
	openAccountVerificationProfile?: (url: string) => Promise<void>;
};

export type EntityCoverActions = {
	covers: ManagerOrpcClient["media"]["entityCovers"];
	thumbnailUrl: (image: EntityCover) => string | Promise<string>;
	releaseThumbnailUrl?: (url: string) => void;
};
export type ManagerScreenBindings = {
	coverActions: EntityCoverActions;
	tagDictionaryActions: TagDictionaryActions;
	clusteringActions: CharacterClusteringReviewActions;
	authorActions: AuthorManagementActions;
	duplicateActions: DuplicateToolActions;
	transferActions: ManagerTransferActions;
};

export function createManagerScreenBindings(
	options: CreateManagerScreenBindingsOptions,
): ManagerScreenBindings {
	const { client, queryClient, openJobs, openMedia } = options;
	const resolveThumbnail = (path: string) =>
		options.resolveThumbnailUrl ? options.resolveThumbnailUrl(path) : path;

	return {
		coverActions: {
			covers: (input) => client.media.entityCovers(input),
			thumbnailUrl: (image) =>
				resolveThumbnail(
					mediaThumbnailPath(image.sourceId, image.mediaId, {
						size: 256,
						cacheKey: new Date(image.modifiedAt).getTime(),
					}),
				),
			releaseThumbnailUrl: options.releaseThumbnailUrl,
		},
		tagDictionaryActions: {
			dictionarySearch: client.tags.dictionarySearch,
			dictionaryDetail: client.tags.dictionaryDetail,
			dictionaryStatus: () => client.tags.dictionaryStatus(),
			dictionaryRefresh: () => client.tags.dictionaryRefresh(),
			dictionaryLegacy: client.tags.dictionaryLegacy,
			dictionaryMigrate: client.tags.dictionaryMigrate,
			openJobEvents: (signal) => client.jobs.events(undefined, { signal }),
		},
		clusteringActions: {
			startClustering: async (input) => {
				const result = await client.characters.startClustering(input);
				void queryClient.invalidateQueries({ queryKey: jobsQueryKeys.all() });
				return result;
			},
			openJobs: () => openJobs(),
			openMedia: (media: ClusteringReviewMedia) =>
				openMedia(media.mediaSourceId, media.id),
			listRuns: () => client.characters.clusteringRuns(),
			listGroups: (input) => client.characters.clusteringGroups(input),
			listMedia: (input) => client.characters.clusteringMedia(input),
			thumbnailUrl: (sourceId, mediaId, modifiedAt) =>
				resolveThumbnail(
					mediaThumbnailPath(sourceId, mediaId, { cacheKey: modifiedAt }),
				),
			releaseThumbnailUrl: options.releaseThumbnailUrl,
		},
		authorActions: {
			accountVerificationEnabled: options.accountVerificationEnabled,
			openAccountVerificationProfile: options.openAccountVerificationProfile,
			beginAccountVerification: (input) =>
				client.authors.beginAccountVerification(input),
			getAccountVerification: (input) =>
				client.authors.getAccountVerification(input),
			confirmAccountVerification: async (input) => {
				const result = await client.authors.confirmAccountVerification(input);
				await queryClient.invalidateQueries();
				return result;
			},
			list: () => client.authors.list(),
			create: (input) => client.authors.create(input),
			updateName: (input) => client.authors.updateName(input),
			listMedia: (input) => client.authors.listMedia(input),
			correctMedia: async (input) => {
				const result = await client.authors.correctMedia(input);
				await queryClient.invalidateQueries();
				return result;
			},
			merge: async (input) => {
				const result = await client.authors.merge(input);
				await queryClient.invalidateQueries();
				return result;
			},
			thumbnailUrl: (sourceId, mediaId) =>
				resolveThumbnail(mediaThumbnailPath(sourceId, mediaId)),
			releaseThumbnailUrl: options.releaseThumbnailUrl,
		},
		duplicateActions: {
			openMedia,
			thumbnailUrl: (item) =>
				resolveThumbnail(
					mediaThumbnailPath(item.mediaSourceId, item.id, {
						cacheKey: new Date(item.modifiedAt).getTime(),
					}),
				),
			releaseThumbnailUrl: options.releaseThumbnailUrl,
		},
		transferActions: {
			exportSource: async (input) => {
				try {
					const job = await client.sources.enqueueExport({
						id: input.sourceId,
						mode: input.format,
						includeImages: input.format === "tar" && input.includeImages,
					});
					await queryClient.invalidateQueries({
						queryKey: jobsQueryKeys.all(),
					});
					toast.info(
						t("manager.exportStartedValueDownloadingWhenReady", {
							value0: String(job.id.slice(0, 8)),
						}),
						{
							duration: JOB_SUBMISSION_TOAST_DURATION_MS,
							action: {
								label: t("actions.viewJobs"),
								onClick: () => openJobs(job.id),
							},
						},
					);
					return {
						fileName: `source-${input.sourceId}-dump.${
							input.format === "ndjson" ? "ndjson" : "tar"
						}`,
						jobId: job.id,
					};
				} catch (error) {
					toast.error(t("manager.exportFailed"), {
						description: error instanceof Error ? error.message : undefined,
					});
					throw error;
				}
			},
			importSource: async (input) => {
				try {
					const job = await client.sources.enqueueImport({
						id: input.sourceId,
						mode: input.format,
						file: input.file,
					});
					await queryClient.invalidateQueries({
						queryKey: jobsQueryKeys.all(),
					});
					toast.success(
						t("manager.restoreQueuedValueTrackItInJobs", {
							value0: String(job.id.slice(0, 8)),
						}),
						{
							duration: JOB_SUBMISSION_TOAST_DURATION_MS,
							action: {
								label: t("actions.viewJobs"),
								onClick: () => openJobs(job.id),
							},
						},
					);
					return { jobId: job.id };
				} catch (error) {
					toast.error(t("manager.restoreFailed"), {
						description: error instanceof Error ? error.message : undefined,
					});
					throw error;
				}
			},
			downloadExport: async (input) => {
				try {
					const blob = await options.downloadArtifact(input.jobId);
					triggerBlobDownload(blob, input.fileName, 0);
					toast.success(
						t("manager.downloadedValue", { value0: String(input.fileName) }),
					);
				} catch (error) {
					toast.error(t("manager.failedToDownloadExport"), {
						description: error instanceof Error ? error.message : undefined,
					});
					throw error;
				}
			},
		},
	};
}
