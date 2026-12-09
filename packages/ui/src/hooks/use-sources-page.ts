import { t } from "@solid-imager/i18n";
import type { SourceSyncResult } from "@solid-imager/core/contract";
import type {
	MediaSourceInfo,
	SafeMediaSource,
} from "@solid-imager/core/sources";
import type { QueryClient, QueryKey } from "@tanstack/solid-query";
import { type Accessor, createSignal } from "solid-js";
import { toast } from "../primitives/toast";
import { type RegisterEvents, useSourcesEvents } from "./use-sources-events";

export type SourcesPageActions = {
	createMediaSource: (data: unknown) => Promise<unknown>;
	updateMediaSource: (id: string, data: unknown) => Promise<unknown>;
	deleteMediaSource: (id: string) => Promise<unknown>;
	syncMediaSources: (ids: string[]) => Promise<{ results: SourceSyncResult[] }>;
};

export type UseSourcesPageOptions = {
	actions: SourcesPageActions;
	queryClient: QueryClient;
	invalidateQueryKey: QueryKey;
	registerEvents?: RegisterEvents;
	getSourceIds?: Accessor<string[]>;
};

export type UseSourcesPageResult = {
	showFormModal: () => boolean;
	setShowFormModal: (v: boolean) => void;
	showDeleteModal: () => boolean;
	setShowDeleteModal: (v: boolean) => void;
	editingSource: () => SafeMediaSource | MediaSourceInfo | null;
	deletingSource: () => SafeMediaSource | MediaSourceInfo | null;
	isDeleting: () => boolean;
	isSyncing: () => boolean;
	handleAddSource: () => void;
	handleEditSource: (source: SafeMediaSource | MediaSourceInfo) => void;
	handleFormSubmit: (sourceData: unknown) => Promise<void>;
	handleDeleteSource: (source: SafeMediaSource | MediaSourceInfo) => void;
	handleDeleteConfirm: (mediaSourceId: string) => Promise<void>;
	handleSyncSource: (
		source: SafeMediaSource | MediaSourceInfo,
	) => Promise<void>;
	handleSyncAll: (sources: SafeMediaSource[] | undefined) => Promise<void>;
};

export function useSourcesPage(
	options: UseSourcesPageOptions,
): UseSourcesPageResult {
	const { actions, queryClient, invalidateQueryKey, getSourceIds } = options;

	const [showFormModal, setShowFormModal] = createSignal(false);
	const [showDeleteModal, setShowDeleteModal] = createSignal(false);
	const [editingSource, setEditingSource] = createSignal<
		SafeMediaSource | MediaSourceInfo | null
	>(null);
	const [deletingSource, setDeletingSource] = createSignal<
		SafeMediaSource | MediaSourceInfo | null
	>(null);
	const [isDeleting, setIsDeleting] = createSignal(false);
	const [isSyncing, setIsSyncing] = createSignal(false);
	let deleting = false;
	let syncing = false;

	const invalidate = () => {
		void queryClient.invalidateQueries({ queryKey: invalidateQueryKey });
	};

	if (getSourceIds) {
		useSourcesEvents({
			get registerEvents() {
				return options.registerEvents;
			},
			sourceIds: getSourceIds,
			queryClient,
			queryKey: invalidateQueryKey,
		});
	}

	const handleAddSource = () => {
		setEditingSource(null);
		setShowFormModal(true);
	};

	const handleEditSource = (source: SafeMediaSource | MediaSourceInfo) => {
		setEditingSource(source);
		setShowFormModal(true);
	};

	const handleFormSubmit = async (sourceData: unknown) => {
		const editing = editingSource();
		try {
			if (editing?.id) {
				await actions.updateMediaSource(editing.id, sourceData);
			} else {
				await actions.createMediaSource(sourceData);
			}
			invalidate();
			setShowFormModal(false);
		} catch (error) {
			toast.error(t("useSourcesPage.failedToSaveSource"), {
				description: error instanceof Error ? error.message : String(error),
			});
			throw error;
		}
	};

	const handleDeleteSource = (source: SafeMediaSource | MediaSourceInfo) => {
		setDeletingSource(source);
		setShowDeleteModal(true);
	};

	const handleDeleteConfirm = async (mediaSourceId: string) => {
		if (deleting) {
			return;
		}
		deleting = true;
		setIsDeleting(true);
		try {
			await actions.deleteMediaSource(mediaSourceId);
			invalidate();
			const currentDeletingId = deletingSource()?.id;
			if (!currentDeletingId || currentDeletingId === mediaSourceId) {
				setShowDeleteModal(false);
				setDeletingSource(null);
			}
		} catch (error) {
			toast.error(t("useSourcesPage.failedToDeleteSource"), {
				description: error instanceof Error ? error.message : String(error),
			});
		} finally {
			deleting = false;
			setIsDeleting(false);
		}
	};

	const handleSyncSource = async (
		source: SafeMediaSource | MediaSourceInfo,
	) => {
		if (!source.id || syncing) {
			return;
		}
		syncing = true;
		setIsSyncing(true);
		toast.info(
			t("useSourcesPage.startingSyncForValue", { value0: String(source.name) }),
		);
		try {
			const { results } = await actions.syncMediaSources([source.id]);
			const result = results.find((item) => item.id === source.id);
			if (!result || !result.success) {
				toast.error(
					t("useSourcesPage.failedToSyncSource", {
						value0: String(source.name),
					}),
					{
						description: String(
							result?.error ??
								t("useSourcesPage.noSynchronizationResultReturned"),
						),
					},
				);
			} else {
				toast.success(
					t("useSourcesPage.syncFinishedForValue", {
						value0: String(source.name),
					}),
				);
			}
			invalidate();
		} catch (error) {
			toast.error(
				t("useSourcesPage.failedToSyncSource", {
					value0: String(source.name),
				}),
				{
					description: error instanceof Error ? error.message : String(error),
				},
			);
		} finally {
			syncing = false;
			setIsSyncing(false);
		}
	};

	const handleSyncAll = async (sources: SafeMediaSource[] | undefined) => {
		if (!sources || sources.length === 0 || syncing) {
			return;
		}

		syncing = true;
		setIsSyncing(true);
		toast.info(t("useSourcesPage.startingSyncForAllSources"));
		try {
			const ids = sources
				.map((source) => source.id)
				.filter((id): id is string => Boolean(id));
			const { results } = await actions.syncMediaSources(ids);
			const completed = ids.filter((id) =>
				results.some((result) => result.id === id && result.success),
			).length;
			if (completed !== ids.length) {
				toast.error(
					t("useSourcesPage.syncFailedForValueOfValueSources", {
						value0: String(ids.length - completed),
						value1: String(ids.length),
					}),
				);
			} else {
				toast.success(t("useSourcesPage.syncFinishedForAllSources"));
			}
			invalidate();
		} catch (error) {
			toast.error(t("useSourcesPage.failedToSyncAllSources"), {
				description: error instanceof Error ? error.message : String(error),
			});
		} finally {
			syncing = false;
			setIsSyncing(false);
		}
	};

	return {
		showFormModal,
		setShowFormModal,
		showDeleteModal,
		setShowDeleteModal,
		editingSource,
		deletingSource,
		isDeleting,
		isSyncing,
		handleAddSource,
		handleEditSource,
		handleFormSubmit,
		handleDeleteSource,
		handleDeleteConfirm,
		handleSyncSource,
		handleSyncAll,
	};
}
