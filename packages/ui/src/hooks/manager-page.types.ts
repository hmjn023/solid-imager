import type { ManagedTag } from "@solid-imager/core/tags";
import type { Character } from "@solid-imager/core/characters";
import type { JobProgressEvent } from "@solid-imager/core/events";
import type { Ip } from "@solid-imager/core/ips";
import type { JobDto, JobStatus } from "@solid-imager/core/jobs";
import type { DuplicateGroup } from "@solid-imager/core/media";
import type { Project } from "@solid-imager/core/projects";
import type { SimilarityModel } from "@solid-imager/core/search";
import type { SafeMediaSource } from "@solid-imager/core/sources";
import type { QueryClient, QueryOptions } from "@tanstack/solid-query";
import type { Accessor, Setter } from "solid-js";
import type { QueryUiState } from "../shared/query-state";
import type {
	ManagerJobHandlers,
	UseBatchJobEventsOptions,
} from "./batch-job-events.types";

export type ManagerEntityType =
	| "projects"
	| "ips"
	| "characters"
	| "tags"
	| "tagging"
	| "vectors"
	| "thumbnails"
	| "duplicates";

export type ManagerCrudEntityType = "projects" | "ips" | "characters" | "tags";

export type ManagerEntity = Project | Ip | Character | ManagedTag;

export type ManagerFormData = {
	name: string;
	description: string;
	ipIds?: string[];
};

export type StartBatchJobResult = {
	success: boolean;
	jobId?: string;
	message: string;
};

export type StartBatchTaggingResult = StartBatchJobResult;

export type ManagerPageQueries = {
	projects: Accessor<Project[] | undefined>;
	ips: Accessor<Ip[] | undefined>;
	characters: Accessor<Character[] | undefined>;
	sources: Accessor<SafeMediaSource[] | undefined>;
};

export type ManagerPageActions = {
	getActiveBatches: () => Promise<JobDto[]>;
	getJob: (jobId: string) => Promise<JobDto>;
	scanBatchEmbeddingTargets?: (input: {
		force: boolean;
		mediaSourceId?: string;
	}) => Promise<{ count: number }>;
	startBatchEmbeddingExtraction?: (input: {
		force: boolean;
		mediaSourceId?: string;
	}) => Promise<StartBatchTaggingResult>;
	createProject: (data: ManagerFormData) => Promise<unknown>;
	updateProject: (
		id: string,
		data: Partial<ManagerFormData>,
	) => Promise<unknown>;
	deleteProject: (id: string) => Promise<unknown>;
	createTag: (data: ManagerFormData) => Promise<unknown>;
	updateTag: (id: string, data: ManagerFormData) => Promise<unknown>;
	deleteTag: (id: string) => Promise<unknown>;
	createIp: (data: ManagerFormData) => Promise<unknown>;
	updateIp: (id: string, data: Partial<ManagerFormData>) => Promise<unknown>;
	deleteIp: (id: string) => Promise<unknown>;
	createCharacter: (data: ManagerFormData) => Promise<unknown>;
	updateCharacter: (
		id: string,
		data: Partial<ManagerFormData>,
	) => Promise<unknown>;
	deleteCharacter: (id: string) => Promise<unknown>;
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
	startThumbnailWarmup: (input: {
		mediaSourceId: string;
		missingOnly: true;
		size: 256;
	}) => Promise<StartBatchJobResult>;
	findDuplicateMedia: (
		mediaSourceId?: string,
	) => Promise<{ groups: DuplicateGroup[] }>;
	bulkDeleteMedia: (sourceId: string, mediaIds: string[]) => Promise<unknown>;
	invalidate: (entityType: ManagerCrudEntityType) => void;
};

export type ManagerPageMutationActions = Omit<ManagerPageActions, "invalidate">;

type QueryOptionsFor<TData> = QueryOptions<TData> & {
	initialData?: undefined;
};

export type ManagerPageQueryOptions = {
	projects: () => QueryOptionsFor<Project[]>;
	tags: () => QueryOptionsFor<ManagedTag[]>;
	ips: () => QueryOptionsFor<Ip[]>;
	characters: () => QueryOptionsFor<Character[]>;
	sources: () => QueryOptionsFor<SafeMediaSource[]>;
};

export type UseManagerPageOptions = {
	queryClient: QueryClient;
	queryOptions: ManagerPageQueryOptions;
	actions: ManagerPageMutationActions;
	initialActiveBatches?: Accessor<JobDto[] | undefined>;
	useBatchJobEvents?: (
		activeJobId: Accessor<string | null>,
		handlers: ManagerJobHandlers,
		options?: UseBatchJobEventsOptions,
	) => void;
	onBatchTaggingStart?: (result: StartBatchTaggingResult) => void;
	onOpenJobs?: (jobId?: string) => void;
};

export type UseManagerPageResult = {
	vectorModel: Accessor<SimilarityModel>;
	setVectorModel: Setter<SimilarityModel>;
	activeTab: Accessor<ManagerEntityType>;
	setActiveTab: Setter<ManagerEntityType>;
	isDialogOpen: Accessor<boolean>;
	setIsDialogOpen: Setter<boolean>;
	isDeleteDialogOpen: Accessor<boolean>;
	setIsDeleteDialogOpen: Setter<boolean>;
	editingItem: Accessor<ManagerEntity | null>;
	itemToDelete: Accessor<ManagerEntity | null>;
	setItemToDelete: Setter<ManagerEntity | null>;
	formData: Accessor<ManagerFormData>;
	setFormData: Setter<ManagerFormData>;
	isSavingEntity: Accessor<boolean>;
	isDeletingEntity: Accessor<boolean>;
	entitySaveError: Accessor<string | null>;
	selectedSourceId: Accessor<string | undefined>;
	setSelectedSourceId: Setter<string | undefined>;
	forceRetag: Accessor<boolean>;
	setForceRetag: Setter<boolean>;
	taggingStatus: Accessor<string | null>;
	activeBatches: Accessor<JobDto[]>;
	activeBatchesFailed: Accessor<boolean>;
	retryActiveBatches: () => void;
	jobProgress: Accessor<(JobProgressEvent & { failed?: number }) | null>;
	jobStatus: Accessor<JobStatus | null>;
	activeJobId: Accessor<string | null>;
	batchPendingAction: Accessor<"scan" | "start" | null>;
	batchDisplayKind: Accessor<"run" | "scan" | "start" | null>;
	displayedJobId: Accessor<string | null>;
	trackBatchJob: (job: JobDto) => void;
	sources: Accessor<SafeMediaSource[]>;
	ips: Accessor<Ip[]>;

	getActiveItems: Accessor<ManagerEntity[]>;
	ipCharacterCounts: Accessor<ReadonlyMap<string, number> | undefined>;
	queryStates: Accessor<{
		projects: QueryUiState<Project[]>;
		tags: QueryUiState<ManagedTag[]>;
		ips: QueryUiState<Ip[]>;
		characters: QueryUiState<Character[]>;
		sources: QueryUiState<SafeMediaSource[]>;
	}>;
	retryQueries: () => Promise<void>;
	openCreateDialog: () => void;
	openEditDialog: (item: ManagerEntity) => void;
	handleSave: () => Promise<void>;
	handleConfirmDelete: () => Promise<void>;
	handleScan: () => Promise<void>;
	handleStartBatchTagging: () => Promise<void>;
	handleStartBatchCcipExtraction: () => Promise<void>;
	handleStartThumbnailWarmup: () => Promise<void>;
	jobHandlers: ManagerJobHandlers;
	// Duplicates tab
	duplicateSourceId: Accessor<string | undefined>;
	setDuplicateSourceId: Setter<string | undefined>;
	duplicateGroups: Accessor<DuplicateGroup[]>;
	keepIds: Accessor<Set<string>>;
	duplicateStatus: Accessor<string | null>;
	isScanningDuplicates: Accessor<boolean>;
	isDeletingDuplicates: Accessor<boolean>;
	isDuplicateDeleteDialogOpen: Accessor<boolean>;
	setIsDuplicateDeleteDialogOpen: Setter<boolean>;
	duplicatesToDelete: Accessor<
		{
			sourceId: string;
			sourceName: string;
			mediaId: string;
			fileName: string;
		}[]
	>;
	handleScanDuplicates: () => Promise<void>;
	handleDeleteDuplicates: () => Promise<void>;
	handleConfirmDeleteDuplicates: () => Promise<void>;
	setKeepForGroup: (groupId: string, mediaId: string) => void;
	keepAllForGroup: (groupId: string) => void;
	isGroupSkipped: (groupId: string) => boolean;
	selectKeepOldest: () => void;
	selectKeepLargest: () => void;
	deleteCount: Accessor<number>;
};
