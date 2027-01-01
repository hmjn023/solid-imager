import { createEventListener } from "@solid-primitives/event-listener";
import type { MediaDetails } from "@solid-imager/core/media";
import type { MediaRegion, RegionChange } from "@solid-imager/core/tagging";
import { t } from "@solid-imager/i18n";
import { useQueryClient } from "@tanstack/solid-query";
import { useLocation, useNavigate } from "@tanstack/solid-router";
import {
	type Accessor,
	createContext,
	createEffect,
	createMemo,
	createSignal,
	createStore,
	onCleanup,
	onSettled,
	type ParentProps,
	reconcile,
	untrack,
	useContext,
} from "solid-js";
import { regionChanged, regionRef } from "./character-crop-modal";
import { trackRegionTags, watchRegionTags } from "./region-job-events";
import { useRegionOverlay } from "./region-overlay";
import { createRegionPreferences } from "./region-preferences";
import { createRegionPreviews } from "./region-previews";
import type { MediaRuntimeValue } from "./media-runtime-context";
import {
	searchQueryKeys,
	sourceMediaQueryKeys,
} from "../query-options/search-query";

export type DetailTab = "media" | "regions";

type MutationMode = "busy" | "mutating" | "silent";

function sameRowRefs(a: MediaRegion[], b: MediaRegion[]): boolean {
	return a.length === b.length && a.every((row, index) => row === b[index]);
}

function sameBox(a: MediaRegion["box"], b: MediaRegion["box"]): boolean {
	return (
		a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
	);
}

export type RegionConfirmationOptions = {
	clearDirty?: boolean;
};

function createRegionSelection(visible: Accessor<MediaRegion[]>) {
	const [selectedMap, setSelectedMap] = createStore<Record<string, boolean>>(
		{},
	);
	const selectable = createMemo(() => visible().filter((row) => !row.stale));
	const checked = createMemo(() =>
		selectable().filter((row) => selectedMap[row.id]),
	);
	return { selectedMap, setSelectedMap, selectable, checked };
}

export type RegionWorkspaceValue = {
	selection: ReturnType<typeof createRegionSelection>;
	media: Accessor<MediaDetails>;
	runtime: MediaRuntimeValue;
	activeTab: Accessor<DetailTab>;
	rows: Accessor<MediaRegion[]>;
	registeredRows: Accessor<MediaRegion[]>;
	visibleRows: Accessor<MediaRegion[]>;
	activeId: Accessor<string>;
	activeRegion: Accessor<MediaRegion | undefined>;
	busy: Accessor<boolean>;
	mutating: Accessor<boolean>;
	error: Accessor<string>;
	notice: Accessor<string>;
	dirty: Accessor<boolean>;
	setDirty: (value: boolean) => void;
	boxDirty: Accessor<boolean>;
	setBoxDirty: (value: boolean) => void;
	preferences: ReturnType<typeof createRegionPreferences>;
	previews: ReturnType<typeof createRegionPreviews>;
	switchTab: (tab: DetailTab) => void;
	selectRegion: (row?: MediaRegion) => void;
	changeRegion: (input: RegionChange) => Promise<void>;
	mutateRegion: (input: RegionChange) => Promise<void>;
	detect: () => Promise<boolean>;
	addBox: (box: MediaRegion["box"], reason: string) => Promise<boolean>;
	editBox: (
		row: MediaRegion,
		box: MediaRegion["box"],
		reason: string,
	) => Promise<boolean>;
	batchRegister: (targets: MediaRegion[]) => Promise<boolean>;
	batchExclude: (
		targets: MediaRegion[],
		onItemDone?: (id: string) => void,
	) => Promise<boolean>;
	restoreCandidate: (row: MediaRegion) => Promise<boolean>;
	deleteRegion: (row: MediaRegion) => Promise<boolean>;
	materialize: (row: MediaRegion, transparent: boolean) => Promise<boolean>;
	registerConfirmation: (
		fn: (
			run: () => void,
			onCancel?: () => void,
			options?: RegionConfirmationOptions,
		) => void,
	) => () => void;
};

const RegionWorkspaceContext = createContext<RegionWorkspaceValue | null>(null);

export function useRegionWorkspace() {
	return useContext(RegionWorkspaceContext);
}

export function RegionWorkspaceProvider(
	props: ParentProps<{
		media: Accessor<MediaDetails>;
		runtime: MediaRuntimeValue;
		embedded?: boolean;
		onUpdate?: () => void;
	}>,
) {
	const overlay = useRegionOverlay();
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const hash = useLocation({ select: (location) => location.hash });
	const preferences = createRegionPreferences();
	const invalidateSearchCaches = (mediaSourceId: string) => {
		void queryClient.invalidateQueries({
			queryKey: searchQueryKeys.all(),
			refetchType: "none",
		});
		void queryClient.invalidateQueries({
			queryKey: sourceMediaQueryKeys.forSource(mediaSourceId),
			refetchType: "none",
		});
	};

	const [mounted, setMounted] = createSignal(false);
	const [activeTab, setActiveTab] = createSignal<DetailTab>("media");
	const [selectedId, setSelectedId] = createSignal("");
	const [rowsStore, setRowsStore] = createStore<MediaRegion[]>([]);
	let latestRows: MediaRegion[] = [];
	const rows = () => rowsStore;
	const applyRows = (next: MediaRegion[], preferredId?: string) => {
		const nextRegistered = next.filter(
			(r) => !r.stale && r.state === "registered",
		);
		if (preferredId && nextRegistered.some((r) => r.id === preferredId)) {
			setSelectedId(preferredId);
		} else {
			const currentSelected = untrack(selectedId);
			if (
				currentSelected &&
				!nextRegistered.some((r) => r.id === currentSelected)
			) {
				setSelectedId(nextRegistered[0]?.id ?? "");
			} else if (!currentSelected && nextRegistered.length > 0) {
				setSelectedId(nextRegistered[0].id);
			}
		}
		latestRows = next;
		setRowsStore(reconcile(next, (item: MediaRegion) => item.id));
	};
	const latestRow = (row: MediaRegion) =>
		latestRows.find((item) => item.id === row.id) ?? row;
	const [busy, setBusy] = createSignal(false);
	const [mutating, setMutating] = createSignal(false);
	const [error, setError] = createSignal("");
	const [notice, setNotice] = createSignal("");
	// Child editors clear their dirty flags synchronously on disposal.
	const [dirty, setDirty] = createSignal(false, { ownedWrite: true });
	const [boxDirty, setBoxDirty] = createSignal(false, { ownedWrite: true });

	let confirmHandler:
		| ((
				run: () => void,
				onCancel?: () => void,
				options?: RegionConfirmationOptions,
		  ) => void)
		| undefined;
	const confirmSelection = (
		run: () => void,
		onCancel?: () => void,
		options?: RegionConfirmationOptions,
	) => {
		if (confirmHandler) {
			confirmHandler(run, onCancel, options);
			return;
		}
		if (dirty() || boxDirty()) {
			onCancel?.();
			return;
		}
		run();
	};
	const confirmActiveMutation = (targetIds: readonly string[]) => {
		if (!dirty() || !targetIds.includes(activeId())) {
			return Promise.resolve(true);
		}
		return new Promise<boolean>((resolve) => {
			confirmSelection(
				() => resolve(true),
				() => resolve(false),
				{ clearDirty: false },
			);
		});
	};

	const registeredRows = createMemo(
		() => rows().filter((r) => !r.stale && r.state === "registered"),
		{ equals: sameRowRefs },
	);
	const visibleRows = createMemo(
		() =>
			rows().filter(
				(r) => preferences.settings().showExcluded || r.state !== "excluded",
			),
		{ equals: sameRowRefs },
	);
	const activeId = createMemo(() => {
		if (activeTab() !== "regions") return "";
		const selected = selectedId();
		const registered = registeredRows();
		if (selected && registered.some((r) => r.id === selected)) {
			return selected;
		}
		return registered[0]?.id ?? "";
	});
	const activeRegion = createMemo(() =>
		registeredRows().find((r) => r.id === activeId()),
	);

	const api = () => props.runtime.client.ai;
	const previews = createRegionPreviews(
		visibleRows,
		() => preferences.settings().transparent,
		(input) => api().renderRegion(input),
		() => activeTab() === "regions",
	);
	let readEpoch = 0;
	let selectionGeneration = 0;
	let mutationCount = 0;
	let busyCount = 0;
	let mutatingCount = 0;
	let mutationQueue: Promise<void> = Promise.resolve();
	let pendingReload: { mediaId: string; requestedId?: string } | null = null;
	const supersedeSelection = (mediaId: string) => {
		selectionGeneration++;
		if (pendingReload?.mediaId === mediaId) {
			pendingReload = { mediaId };
		}
	};
	const drainPendingReload = () => {
		if (!pendingReload) return;
		const pending = pendingReload;
		pendingReload = null;
		void runRead(
			pending.mediaId === props.media().id ? pending.requestedId : undefined,
		);
	};

	const acquireBusy = () => {
		busyCount++;
		setBusy(true);
	};
	const releaseBusy = () => {
		busyCount--;
		if (busyCount === 0) setBusy(false);
	};

	onSettled(() => {
		preferences.load();
		setMounted(true);
	});

	onCleanup(
		watchRegionTags((id) => {
			if (props.media().id === id) reload();
		}),
	);

	function enqueueMutation<T>(
		task: (mediaId: string) => Promise<T>,
		mode: MutationMode = "busy",
	): Promise<T> {
		const id = props.media().id;
		mutationCount++;
		if (mode === "busy") {
			acquireBusy();
		} else if (mode === "mutating") {
			mutatingCount++;
			setMutating(true);
		}
		readEpoch++;
		const execution = mutationQueue.then(async () => {
			if (props.media().id !== id) {
				throw new Error(t("regions.error"));
			}
			return await task(id);
		});
		mutationQueue = execution.then(
			() => undefined,
			() => undefined,
		);
		return execution.finally(() => {
			mutationCount--;
			if (mode === "busy") {
				releaseBusy();
			} else if (mode === "mutating") {
				mutatingCount--;
				if (mutatingCount === 0) setMutating(false);
			}
			if (mutationCount === 0 && pendingReload) {
				drainPendingReload();
			}
		});
	}

	async function runRead(nextRequestedId?: string, clearError = true) {
		const id = props.media().id;
		if (mutationCount > 0) {
			pendingReload = {
				mediaId: id,
				requestedId:
					nextRequestedId ??
					(pendingReload?.mediaId === id
						? pendingReload.requestedId
						: undefined),
			};
			return;
		}
		const token = ++readEpoch;
		const readSelectionGeneration = selectionGeneration;
		const showBusy = rowsStore.length === 0;
		if (showBusy) acquireBusy();
		if (clearError) setError("");
		try {
			let data = await api().listRegions({ mediaId: id });
			if (token !== readEpoch || props.media().id !== id) return;

			const requestedForRead =
				selectionGeneration === readSelectionGeneration
					? nextRequestedId
					: undefined;
			if (requestedForRead) {
				const target = data.find(
					(r) =>
						r.id === requestedForRead && !r.stale && r.state === "registered",
				);
				if (target) {
					try {
						data = await enqueueMutation(
							() =>
								api().changeRegion({
									...regionRef(target),
									action: "view",
								}),
							"silent",
						);
					} catch {
						if (props.media().id === id) setError(t("regions.error"));
					}
					if (props.media().id !== id) return;
				}
			}

			const registered = data.filter(
				(r) => !r.stale && r.state === "registered",
			);
			const previous = activeRegion();
			if (dirty() && previous) {
				const fresh = registered.find((r) => r.id === previous.id);
				if (
					!fresh ||
					fresh.label !== previous.label ||
					fresh.description !== previous.description ||
					fresh.favorite !== previous.favorite ||
					fresh.rating !== previous.rating
				) {
					setError(t("regions.stale"));
					return;
				}
			}

			applyRows(
				data,
				selectionGeneration === readSelectionGeneration
					? nextRequestedId
					: undefined,
			);
		} catch (e) {
			if (token === readEpoch && props.media().id === id) {
				setError(e instanceof Error ? e.message : t("regions.error"));
			}
		} finally {
			if (showBusy) releaseBusy();
			if (token === readEpoch && mutationCount === 0 && pendingReload) {
				drainPendingReload();
			}
		}
	}

	async function applyChange(
		input: RegionChange,
		rethrow = false,
		mode: MutationMode = input.action === "view"
			? "silent"
			: input.action === "metadata" ||
				  input.action === "link" ||
				  input.action === "tags"
				? "mutating"
				: "busy",
	) {
		const id = props.media().id;
		const sourceId = props.media().mediaSourceId;
		if (mode !== "silent") {
			setError("");
			setNotice("");
		}
		try {
			const data = await enqueueMutation(async () => {
				let resolvedInput = input;
				if (input.action === "view") {
					const target = latestRows.find(
						(item) =>
							item.id === input.id &&
							!item.stale &&
							item.state === "registered",
					);
					if (!target) return null;
					resolvedInput = { ...input, ...regionRef(target) };
				}
				const next = await api().changeRegion(resolvedInput);
				if (input.action !== "view") {
					invalidateSearchCaches(sourceId);
				}
				if (props.media().id === id) applyRows(next);
				return next;
			}, mode);
			if (!data || props.media().id !== id) return;
			if (input.action === "promote") props.onUpdate?.();
		} catch (e) {
			if (props.media().id === id && !dirty() && mode !== "silent") {
				void runRead(undefined, false);
			}
			if (rethrow) throw e;
			if (props.media().id === id) {
				setError(e instanceof Error ? e.message : t("regions.error"));
			}
		}
	}

	const reload = () => {
		const id = props.media().id;
		if (busy() || mutationCount > 0) {
			pendingReload = {
				mediaId: id,
				requestedId:
					pendingReload?.mediaId === id ? pendingReload.requestedId : undefined,
			};
			return;
		}
		void runRead();
	};

	const navigateHash = (nextHash: string) => {
		void navigate({
			hash: nextHash,
			search: true,
			state: true,
			resetScroll: false,
			ignoreBlocker: true,
		});
	};

	const switchTab = (tab: DetailTab) => {
		if (tab === activeTab()) return;
		confirmSelection(() => {
			supersedeSelection(props.media().id);
			if (tab === "media") {
				overlay?.setVisible(false);
				navigateHash("");
			} else {
				navigateHash("regions");
			}
		});
	};

	const selectRegion = (row?: MediaRegion) => {
		const targetHash = row ? `region-${row.id}` : "regions";
		if (
			activeTab() === "regions" &&
			((row && row.id === activeId()) || (!row && !activeId()))
		) {
			return;
		}
		confirmSelection(() => {
			supersedeSelection(props.media().id);
			if (props.embedded || hash().replace(/^#/, "") === targetHash) {
				setActiveTab("regions");
				if (row) {
					setSelectedId(row.id);
					void applyChange({ ...regionRef(row), action: "view" });
				} else {
					setSelectedId("");
				}
				return;
			}
			navigateHash(targetHash);
		});
	};

	if (overlay) {
		onSettled(() =>
			overlay.connect({
				rows: registeredRows,
				active: () => (activeTab() === "regions" ? activeId() : ""),
				busy,
				select: (row) => {
					if (row) selectRegion(row);
					else switchTab("media");
				},
			}),
		);
	}

	let loadedMedia = "";
	createEffect(
		() =>
			[
				mounted(),
				props.media().id,
				props.embedded ? "regions" : hash(),
			] as const,
		([isMounted, id, fragment]) => {
			if (!isMounted) return;
			untrack(() => {
				const regionMatch = fragment.match(/^#?region-(.+)$/)?.[1] ?? "";
				const isRegionsTab =
					fragment === "regions" ||
					fragment === "#regions" ||
					Boolean(regionMatch);
				setActiveTab(isRegionsTab ? "regions" : "media");
				setNotice("");

				if (loadedMedia !== id) {
					loadedMedia = id;
					supersedeSelection(id);
					setSelectedId("");
					applyRows([]);
					setDirty(false);
					setBoxDirty(false);
					void runRead(regionMatch);
					return;
				}
				const target = registeredRows().find((row) => row.id === regionMatch);
				if (target) {
					supersedeSelection(id);
					setSelectedId(target.id);
					void applyChange({ ...regionRef(target), action: "view" });
				} else if (regionMatch || busy()) {
					supersedeSelection(id);
					void runRead(regionMatch);
				} else {
					supersedeSelection(id);
				}
			});
		},
	);

	createEventListener(regionChanged, "change", reload);
	onCleanup(() => {
		readEpoch++;
	});

	async function runTask(
		task: (mediaId: string, sourceId: string) => Promise<MediaRegion[] | void>,
		notify = true,
	): Promise<boolean> {
		const id = props.media().id;
		const sourceId = props.media().mediaSourceId;
		setError("");
		setNotice("");
		try {
			const next = await enqueueMutation(async (mediaId) => {
				const result = await task(mediaId, sourceId);
				if (props.media().id === mediaId && result) applyRows(result);
				return result;
			});
			if (props.media().id !== id) return false;
			if (next && notify) {
				regionChanged.dispatchEvent(new Event("change"));
			}
			return true;
		} catch (e) {
			if (props.media().id === id) {
				setError(
					e instanceof Error
						? e.message
						: t("characterCropModal.unknownErrorOccurred"),
				);
			}
			return false;
		}
	}

	const detect = () =>
		runTask(async (mediaId, sourceId) => {
			await api().detectAndCropCharacters({
				mediaId,
				transparent: false,
			});
			invalidateSearchCaches(sourceId);
			return api().listRegions({ mediaId });
		});

	const addBox = (box: MediaRegion["box"], reason: string) =>
		runTask(async (mediaId, sourceId) => {
			const next = await api().changeRegion({
				action: "add",
				mediaId,
				box,
				reason,
			});
			invalidateSearchCaches(sourceId);
			setNotice(t("review.boxSaved"));
			return next;
		});

	const editBox = (
		row: MediaRegion,
		box: MediaRegion["box"],
		reason: string,
	) => {
		const expectedRef = regionRef(row);
		const expectedReason = row.manualReason;
		const expectedBox = { ...row.box };
		return runTask(async (_mediaId, sourceId) => {
			const latest = latestRows.find(
				(item) =>
					item.id === expectedRef.id &&
					item.manualReason === expectedReason &&
					sameBox(item.box, expectedBox),
			);
			const next = await api().changeRegion({
				action: "edit",
				...(latest ? regionRef(latest) : expectedRef),
				box,
				reason,
			});
			invalidateSearchCaches(sourceId);
			setNotice(t("review.boxSaved"));
			return next;
		});
	};

	const batchRegister = (targets: MediaRegion[]) =>
		runTask(async (mediaId, sourceId) => {
			const { ccip, gemma2, pixai } = preferences.settings();
			const { jobIds } = await api().queueRegionTags({
				targets: targets.map((row) => regionRef(latestRow(row))),
				register: true,
				extraction: { ccip, gemma2, pixai },
			});
			invalidateSearchCaches(sourceId);
			if (jobIds.length) {
				trackRegionTags(mediaId, jobIds, props.runtime.client.jobs);
			}
			if (props.media().id !== mediaId) return;
			setNotice(
				ccip || gemma2 || pixai
					? t("regions.queued", { count: String(targets.length) })
					: t("regions.saved"),
			);
			return api().listRegions({ mediaId });
		});

	const batchExclude = async (
		targets: MediaRegion[],
		onItemDone?: (id: string) => void,
	) => {
		const confirmed = await confirmActiveMutation(targets.map((row) => row.id));
		if (!confirmed) return false;
		return runTask(async (mediaId, sourceId) => {
			for (const row of targets) {
				const updated = await api().changeRegion({
					...regionRef(latestRow(row)),
					action: "state",
					state: "excluded",
				});
				invalidateSearchCaches(sourceId);
				if (props.media().id !== mediaId) return;
				applyRows(updated);
				onItemDone?.(row.id);
				regionChanged.dispatchEvent(new Event("change"));
			}
			return api().listRegions({ mediaId });
		});
	};

	const restoreCandidate = async (row: MediaRegion) => {
		const confirmed = await confirmActiveMutation([row.id]);
		if (!confirmed) return false;
		return runTask(async (_mediaId, sourceId) => {
			const next = await api().changeRegion({
				...regionRef(latestRow(row)),
				action: "state",
				state: "candidate",
			});
			invalidateSearchCaches(sourceId);
			return next;
		});
	};

	const deleteRegion = async (row: MediaRegion) => {
		const confirmed = await confirmActiveMutation([row.id]);
		if (!confirmed) return false;
		return runTask(async (_mediaId, sourceId) => {
			const next = await api().changeRegion({
				...regionRef(latestRow(row)),
				action: "delete",
			});
			invalidateSearchCaches(sourceId);
			return next;
		});
	};

	const materialize = (row: MediaRegion, transparent: boolean) =>
		runTask(async (_mediaId, sourceId) => {
			await api().materializeRegion({
				...regionRef(latestRow(row)),
				transparent,
			});
			invalidateSearchCaches(sourceId);
			setNotice(t("regions.created"));
		});

	const value: RegionWorkspaceValue = {
		selection: createRegionSelection(visibleRows),
		media: props.media,
		runtime: props.runtime,
		activeTab,
		rows,
		registeredRows,
		visibleRows,
		activeId,
		activeRegion,
		busy,
		mutating,
		error,
		notice,
		dirty,
		setDirty,
		boxDirty,
		setBoxDirty,
		preferences,
		previews,
		switchTab,
		selectRegion,
		changeRegion: async (input) => {
			await applyChange(input);
		},
		mutateRegion: async (input) => {
			await applyChange(input, true);
		},
		detect,
		addBox,
		editBox,
		batchRegister,
		batchExclude,
		restoreCandidate,
		deleteRegion,
		materialize,
		registerConfirmation: (fn) => {
			confirmHandler = fn;
			return () => {
				if (confirmHandler === fn) confirmHandler = undefined;
			};
		},
	};

	return (
		<RegionWorkspaceContext value={value}>
			{props.children}
		</RegionWorkspaceContext>
	);
}
