import type { Character } from "@solid-imager/core/characters";
import type { Ip } from "@solid-imager/core/ips";
import type { Project } from "@solid-imager/core/projects";
import type { SafeMediaSource } from "@solid-imager/core/sources";
import { isServer } from "@solidjs/web";
import { type QueryClient, useQuery } from "@tanstack/solid-query";
import { createMemo, createSignal } from "solid-js";
import { prefetchQueryOnClient } from "../query-options";
import { readQueryData, toQueryUiState } from "../shared/query-state";
import { toast } from "../primitives/toast";
import { createManagerBatchController } from "./manager-batch-controller";
import { createManagerDuplicatesState } from "./manager-duplicates-state";
import { createManagerEntityCrud } from "./manager-entity-crud";
import type {
	ManagerEntity,
	ManagerEntityType,
	ManagerPageQueries,
	ManagerPageQueryOptions,
	UseManagerPageOptions,
	UseManagerPageResult,
} from "./manager-page.types";

export type {
	ManagerCrudEntityType,
	ManagerEntity,
	ManagerEntityType,
	ManagerFormData,
	ManagerPageActions,
	ManagerPageMutationActions,
	ManagerPageQueries,
	ManagerPageQueryOptions,
	StartBatchJobResult,
	StartBatchTaggingResult,
	UseManagerPageOptions,
	UseManagerPageResult,
} from "./manager-page.types";

export function prefetchManagerPageQueries(
	queryClient: QueryClient,
	queryOptions: ManagerPageQueryOptions,
): void {
	prefetchQueryOnClient(() =>
		queryClient.query(queryOptions.projects()).then(
			() => undefined,
			() => undefined,
		),
	);
	prefetchQueryOnClient(() =>
		queryClient.query(queryOptions.ips()).then(
			() => undefined,
			() => undefined,
		),
	);
	prefetchQueryOnClient(() =>
		queryClient.query(queryOptions.characters()).then(
			() => undefined,
			() => undefined,
		),
	);
	prefetchQueryOnClient(() =>
		queryClient.query(queryOptions.sources()).then(
			() => undefined,
			() => undefined,
		),
	);
}

/** Manages Manager actions and selections, restores the locally tracked job, and refreshes server batch snapshots on job events and reconnects. */
export function useManagerPage(
	options: UseManagerPageOptions,
): UseManagerPageResult {
	const {
		actions,
		queryClient,
		queryOptions,
		initialActiveBatches,
		useBatchJobEvents,
		onBatchTaggingStart,
		onOpenJobs,
	} = options;
	const projects = useQuery<Project[]>(queryOptions.projects);
	const ipsQuery = useQuery<Ip[]>(() => ({
		...queryOptions.ips(),
		enabled: !isServer,
	}));
	const characters = useQuery<Character[]>(() => ({
		...queryOptions.characters(),
		enabled: !isServer,
	}));
	const sourcesQuery = useQuery<SafeMediaSource[]>(() => ({
		...queryOptions.sources(),
		enabled: !isServer,
	}));

	const [activeTab, setActiveTab] = createSignal<ManagerEntityType>("projects");
	const tags = useQuery(() => ({
		...queryOptions.tags(),
		enabled: !isServer && activeTab() === "tags",
	}));
	const queries: ManagerPageQueries = {
		projects: () => readQueryData(projects),
		ips: () => readQueryData(ipsQuery),
		characters: () => readQueryData(characters),
		sources: () => readQueryData(sourcesQuery),
	};

	const entityCrud = createManagerEntityCrud({
		activeTab,
		actions,
		queryClient,
		queryOptions,
	});

	const batchController = createManagerBatchController({
		activeTab,
		setActiveTab,
		actions,
		queryClient,
		initialActiveBatches,
		useBatchJobEvents,
		onBatchTaggingStart,
		onOpenJobs,
	});

	const duplicates = createManagerDuplicatesState({
		findDuplicateMedia: actions.findDuplicateMedia,
		bulkDeleteMedia: actions.bulkDeleteMedia,
		sourceName: (id) =>
			queries.sources()?.find((source) => source.id === id)?.name ?? id,
		success: (message) => toast.success(message),
		error: (message) => toast.error(message),
	});

	const sources = () => queries.sources() || [];
	const ips = () => queries.ips() || [];

	// Track the committed response once per update, not every field of every item.
	const getActiveItems = createMemo(() => {
		const tab = activeTab();
		if (
			tab !== "projects" &&
			tab !== "ips" &&
			tab !== "characters" &&
			tab !== "tags"
		)
			return [];
		const queries = { projects, ips: ipsQuery, characters, tags };
		if (!queries[tab].dataUpdatedAt) return [];
		return (
			queryClient.getQueryData<ManagerEntity[]>(queryOptions[tab]().queryKey) ??
			[]
		);
	});
	const ipCharacterCounts = createMemo(() => {
		if (activeTab() !== "ips" || !characters.isSuccess) return;
		if (!characters.dataUpdatedAt) return;
		const counts = new Map<string, number>();
		const data = queryClient.getQueryData<Character[]>(
			queryOptions.characters().queryKey,
		);
		for (const character of data ?? []) {
			for (const ip of character.ips)
				counts.set(ip.id, (counts.get(ip.id) ?? 0) + 1);
		}
		return counts;
	});
	const queryStates = () => ({
		tags: toQueryUiState(tags, { isEmpty: (data) => data.length === 0 }),
		projects: toQueryUiState(projects, {
			isEmpty: (data) => data.length === 0,
		}),
		ips: toQueryUiState(ipsQuery, {
			isEmpty: (data) => data.length === 0,
		}),
		characters: toQueryUiState(characters, {
			isEmpty: (data) => data.length === 0,
		}),
		sources: toQueryUiState(sourcesQuery, {
			isEmpty: (data) => data.length === 0,
		}),
	});

	const retryQueries = async () => {
		await Promise.all([
			projects.refetch(),
			activeTab() === "tags" ? tags.refetch() : undefined,
			ipsQuery.refetch(),
			characters.refetch(),
			sourcesQuery.refetch(),
		]);
	};

	return {
		activeTab,
		setActiveTab,
		...entityCrud,
		...batchController,
		sources,
		ips,

		getActiveItems,
		ipCharacterCounts,
		queryStates,
		retryQueries,
		// Duplicates
		duplicateSourceId: duplicates.sourceId,
		setDuplicateSourceId: duplicates.setSourceId,
		duplicateGroups: duplicates.groups,
		keepIds: duplicates.keepIds,
		duplicateStatus: duplicates.status,
		isScanningDuplicates: duplicates.scanning,
		isDeletingDuplicates: duplicates.deleting,
		isDuplicateDeleteDialogOpen: duplicates.dialogOpen,
		setIsDuplicateDeleteDialogOpen: duplicates.setDialogOpen,
		duplicatesToDelete: duplicates.itemsToDelete,
		handleScanDuplicates: duplicates.scan,
		handleDeleteDuplicates: async () => duplicates.prepareDelete(),
		setKeepForGroup: duplicates.setKeepForGroup,
		keepAllForGroup: duplicates.keepAllForGroup,
		isGroupSkipped: duplicates.isGroupSkipped,
		selectKeepOldest: duplicates.selectKeepOldest,
		selectKeepLargest: duplicates.selectKeepLargest,
		handleConfirmDeleteDuplicates: duplicates.confirmDelete,
		deleteCount: duplicates.deleteCount,
	};
}
