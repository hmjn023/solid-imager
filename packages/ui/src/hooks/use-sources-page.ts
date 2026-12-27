import type { SourceSyncStatusEvent } from "@solid-imager/core/events";
import { t } from "@solid-imager/i18n";
import type { SourceSyncResult } from "@solid-imager/core/contract";
import type {
	MediaSourceInfo,
	SafeMediaSource,
} from "@solid-imager/core/sources";
import type { QueryClient, QueryKey } from "@tanstack/solid-query";
import { type Accessor, createSignal, latest } from "solid-js";
import { toast } from "../primitives/toast";
import { sourceSyncError } from "../shared/source-sync-error";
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
	scanProgress?: Accessor<
		ReadonlyMap<string, SourceSyncStatusEvent["progress"]>
	>;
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
	const [scanProgress, setScanProgress] = createSignal(
		new Map<string, SourceSyncStatusEvent["progress"]>(),
	);
	let deleting = false;
	let syncing = false;
	let manualIds = new Set<string>();

	const invalidate = () => {
		void queryClient.invalidateQueries({ queryKey: invalidateQueryKey });
	};

	const finishSync = () => {
		const ids = manualIds;
		setScanProgress((previous) => {
			const next = new Map(previous);
			for (const id of ids) next.delete(id);
			return next;
		});
		manualIds = new Set();
		syncing = false;
		setIsSyncing(false);
		invalidate();
	};
	if (getSourceIds) {
		let connected = false;
		useSourcesEvents({
			get registerEvents() {
				return options.registerEvents;
			},
			sourceIds: getSourceIds,
			isManualSync: (id) => manualIds.has(id),
			// The stream has no replay. Reconcile missed terminal events with the source list.
			onConnected: () => {
				// The initial list query covers the first connection. On reconnect,
				// reuse an in-flight refresh instead of aborting the same GET.
				const reconcile = connected || scanProgress().size > 0;
				connected = true;
				if (!reconcile) return;
				setScanProgress((previous) => (previous.size ? new Map() : previous));
				void queryClient.invalidateQueries(
					{ queryKey: invalidateQueryKey },
					{ cancelRefetch: false },
				);
			},
			onStatus: ({ mediaSourceId, status, progress }) => {
				setScanProgress((previous) => {
					const next = new Map(previous);
					if (status === "syncing") next.set(mediaSourceId, progress);
					else next.delete(mediaSourceId);
					return next;
				});
			},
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
			manualIds.add(source.id);
			const { results } = await actions.syncMediaSources([source.id]);
			const result = results.find((item) => item.id === source.id);
			if (!result || !result.success) {
				toast.error(
					t("useSourcesPage.failedToSyncSource", {
						value0: String(source.name),
					}),
					{
						description: String(
							sourceSyncError(result?.error) ??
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
			finishSync();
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
			manualIds = new Set(ids);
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
		} catch (error) {
			toast.error(t("useSourcesPage.failedToSyncAllSources"), {
				description: error instanceof Error ? error.message : String(error),
			});
		} finally {
			finishSync();
		}
	};

	return {
		scanProgress: () => latest(scanProgress),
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
