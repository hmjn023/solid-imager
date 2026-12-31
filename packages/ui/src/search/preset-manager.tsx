import { useRenderedSearchState } from "./search-initial-state";
import { t } from "@solid-imager/i18n";
import {
	type SearchGroup,
	searchGroupSchema,
	getSearchConditionFromState,
	preparePresetState,
	defaultState,
	type SearchState,
} from "@solid-imager/core/search";
import {
	type Preset,
	type CreatePresetRequest,
	type UpdatePresetRequest,
} from "@solid-imager/core/presets";
import Trash2 from "@lucide/solid/icons/trash";
import { deepEqual } from "@solid-imager/core/utils";
import {
	createEffect,
	createMemo,
	createSignal,
	refresh,
	Show,
} from "solid-js";
import type { StoreSetter } from "solid-js";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "../primitives/alert-dialog";
import { Button } from "../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "../primitives/dialog";
import { FormError } from "../primitives/form-message";
import { Input } from "../primitives/input";
import { Label } from "../primitives/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "../primitives/select";
import { setSearchState } from "../stores/search-store";
import { toast } from "../primitives/toast";
import { cn } from "../utils/cn";

export interface PresetManagerClient {
	list(): Promise<Preset[]>;
	create(data: CreatePresetRequest): Promise<unknown>;
	update?(id: number, data: UpdatePresetRequest): Promise<unknown>;
	delete(id: number): Promise<unknown>;
}

type PresetManagerProps = {
	presetClient: PresetManagerClient;
	class?: string;
	onAction?: () => void;
	state?: SearchState;
	setState?: StoreSetter<SearchState>;
};

function normalizeSearchCondition(condition: SearchGroup | undefined) {
	return searchGroupSchema.assert(
		condition ?? {
			type: "group",
			operator: "and",
			children: [],
		},
	);
}

function createClearedSearchState(state: SearchState): SearchState {
	return {
		...defaultState,
		mode: state.mode,
		selectedSource: state.selectedSource,
		sortBy: state.sortBy,
		sortOrder: state.sortOrder,
		tagMode: state.tagMode,
	};
}

export function PresetManager(props: PresetManagerProps) {
	const presets = createMemo(() => props.presetClient.list(), {
		ssrSource: "client",
	});
	const renderedState = useRenderedSearchState();
	const currentState = () => props.state ?? renderedState();
	const updateState = props.setState ?? setSearchState;

	const [isSaveDialogOpen, setIsSaveDialogOpen] = createSignal(false);
	const [confirmSaveDiscard, setConfirmSaveDiscard] = createSignal(false);
	const [isDeleteDialogOpen, setIsDeleteDialogOpen] = createSignal(false);
	const [presetToDelete, setPresetToDelete] = createSignal<number | null>(null);
	const [newPresetName, setNewPresetName] = createSignal("");
	const [isSaving, setIsSaving] = createSignal(false);
	const [saveError, setSaveError] = createSignal<string | null>(null);
	const [isDeleting, setIsDeleting] = createSignal(false);
	const [deleteError, setDeleteError] = createSignal<string | null>(null);
	const [selectedPresetId, setSelectedPresetId] = createSignal<string | null>(
		() => {
			const active = currentState().activePresetId;
			return active ? String(active) : null;
		},
	);
	let draftName = "";
	const [overwrite, setOverwrite] = createSignal(false);
	const selectedPreset = () =>
		presets().find((item) => String(item.id) === selectedPresetId());
	const isSaveDirty = () => newPresetName().trim().length > 0;
	const requestCloseSaveDialog = () => {
		if (isSaving()) return;
		if (isSaveDirty()) {
			setConfirmSaveDiscard(true);
			return;
		}
		setIsSaveDialogOpen(false);
		setSaveError(null);
	};

	const handleSave = async (event: Event) => {
		event.preventDefault();
		const trimmedName = newPresetName().trim();
		if (isSaving() || !trimmedName) {
			return;
		}

		const state = currentState();
		const condition = getSearchConditionFromState(state);
		if (!condition) {
			setSaveError(t("presetManager.noSearchConditions"));
			return;
		}

		setSaveError(null);
		setIsSaving(true);
		try {
			const data: CreatePresetRequest = {
				name: trimmedName,
				value: condition,
				sort: state.sortBy,
				order: state.sortOrder,
				mode: state.mode === "simple" ? "simple" : "pro",
			};
			if (overwrite()) {
				const selected = selectedPreset();
				if (!selected || !props.presetClient.update)
					throw new Error(t("presetManager.couldNotSavePreset"));
				await props.presetClient.update(selected.id, data);
			} else await props.presetClient.create(data);
			setIsSaveDialogOpen(false);
			setNewPresetName("");
			void refresh(presets).catch(() => undefined);
			toast.success(t("presetManager.presetSaved"));
			props.onAction?.();
		} catch {
			setSaveError(t("presetManager.couldNotSavePreset"));
			toast.error(t("presetManager.couldNotSavePreset"));
		} finally {
			setIsSaving(false);
		}
	};

	const confirmDelete = (id: number) => {
		setPresetToDelete(id);
		setDeleteError(null);
		setIsDeleteDialogOpen(true);
	};

	const executeDelete = async () => {
		const id = presetToDelete();
		if (!id || isDeleting()) {
			return;
		}

		setDeleteError(null);
		setIsDeleting(true);
		try {
			await props.presetClient.delete(id);
			if (selectedPresetId() === String(id)) {
				setSelectedPresetId(null);
			}
			void refresh(presets).catch(() => undefined);
			setIsDeleteDialogOpen(false);
			setPresetToDelete(null);
		} catch {
			setDeleteError(t("presetManager.couldNotDeletePreset"));
			toast.error(t("presetManager.couldNotDeletePreset"));
		} finally {
			setIsDeleting(false);
		}
	};

	const handleLoad = () => {
		const id = selectedPresetId();
		if (!id) {
			return;
		}
		const preset = presets().find((item) => item.id === Number(id));
		if (preset) {
			updateState((draft) => {
				Object.assign(draft, preparePresetState(preset, currentState()));
			});
			props.onAction?.();
		}
	};

	const handleClearSelection = () => {
		setSelectedPresetId(null);
		updateState((draft) => {
			Object.assign(draft, createClearedSearchState(currentState()));
		});
		props.onAction?.();
	};

	const renderControls = () => (
		<div
			class={cn("@container/presets flex w-full flex-col gap-2", props.class)}
		>
			<AlertDialog
				onOpenChange={(open) => {
					if (!isDeleting()) {
						setIsDeleteDialogOpen(open);
						if (!open) {
							setPresetToDelete(null);
							setDeleteError(null);
						}
					}
				}}
				open={isDeleteDialogOpen()}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("actions.deletePreset")}</AlertDialogTitle>
						<AlertDialogDescription>
							{t("presetManager.deleteThisPresetThisActionCannotBeUndone")}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<FormError message={deleteError()} />
					<AlertDialogFooter>
						<AlertDialogCancel
							class="min-h-11 sm:min-h-9"
							disabled={isDeleting()}
						>
							{t("actions.cancel")}
						</AlertDialogCancel>
						<AlertDialogAction
							aria-busy={isDeleting()}
							class="min-h-11 sm:min-h-9"
							disabled={isDeleting()}
							onClick={(event) => {
								event.preventDefault();
								void executeDelete();
							}}
							variant="destructive"
						>
							{isDeleting() ? t("status.deleting") : t("actions.delete")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			<div class="flex items-center gap-2">
				<div class="min-w-0 flex-1">
					<Select<string>
						itemComponent={(itemProps) => {
							const preset = () =>
								presets().find(
									(item) => String(item.id) === itemProps.item.rawValue,
								);
							return (
								<SelectItem
									class="flex w-full justify-between gap-2"
									item={itemProps.item}
								>
									<span>{preset()?.name}</span>
								</SelectItem>
							);
						}}
						onChange={setSelectedPresetId}
						options={presets().map((preset) => String(preset.id))}
						placeholder={t("presetManager.selectAPreset")}
						value={selectedPresetId()}
					>
						<SelectTrigger
							aria-label={t("presetManager.selectAPreset")}
							class="w-full"
						>
							<SelectValue<string>>
								{(state) => {
									const preset = presets().find(
										(item) => String(item.id) === state.selectedOption(),
									);
									return (
										<span class="truncate">
											{preset ? preset.name : t("presetManager.selectAPreset")}
										</span>
									);
								}}
							</SelectValue>
						</SelectTrigger>
						<SelectContent />
					</Select>
				</div>

				<Show when={selectedPresetId()}>
					<Button
						aria-label={t("actions.clearSelection")}
						class="size-11 shrink-0 sm:size-9"
						onClick={handleClearSelection}
						size="icon"
						title={t("actions.clearSelection")}
						variant="ghost"
					>
						<svg
							class="size-4"
							fill="none"
							height="16"
							stroke="currentColor"
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							viewBox="0 0 24 24"
							width="16"
							xmlns="http://www.w3.org/2000/svg"
						>
							<title>{t("actions.clearSelection")}</title>
							<path d="M18 6 6 18" />
							<path d="m6 6 12 12" />
						</svg>
					</Button>
				</Show>
			</div>

			<div class="flex w-full flex-wrap items-center gap-2 @max-[15rem]/presets:[&>button]:basis-full">
				<Button
					class="min-h-11 flex-1 sm:min-h-9"
					disabled={!selectedPresetId()}
					onClick={handleLoad}
					variant="outline"
				>
					{t("presetManager.load")}
				</Button>

				<Dialog
					onOpenChange={(open) => {
						if (open) {
							setSaveError(null);
							setConfirmSaveDiscard(false);
							setOverwrite(false);
							setIsSaveDialogOpen(true);
						} else {
							requestCloseSaveDialog();
						}
					}}
					open={isSaveDialogOpen()}
				>
					<DialogTrigger
						data-save-preset=""
						as={Button}
						class="h-auto min-h-11 flex-auto whitespace-normal sm:min-h-9"
						variant="outline"
					>
						{t("presetManager.saveAsPreset")}
					</DialogTrigger>
					<DialogContent closeDisabled={isSaving()}>
						<DialogHeader>
							<DialogTitle>
								{t("presetManager.saveCurrentSearchConditions")}
							</DialogTitle>
							<DialogDescription>
								{t("presetManager.nameAndSaveTheCurrentSearchConditions")}
							</DialogDescription>
						</DialogHeader>
						<form
							class="grid gap-4"
							onSubmit={(event) => {
								void handleSave(event);
							}}
						>
							<div class="grid gap-2 sm:grid-cols-4 sm:items-center sm:gap-4">
								<Label class="sm:text-right" for="preset-save-name">
									{t("labels.name")}
								</Label>
								<Input
									class="sm:col-span-3"
									disabled={isSaving()}
									id="preset-save-name"
									onInput={(event) => {
										setNewPresetName(event.currentTarget.value);
										if (saveError()) setSaveError(null);
									}}
									value={newPresetName()}
								/>
							</div>
							<Show when={props.presetClient.update && selectedPreset()}>
								{(preset) => (
									<Label class="flex items-center gap-2">
										<input
											type="checkbox"
											disabled={isSaving()}
											checked={overwrite()}
											onChange={(event) => {
												const checked = event.currentTarget.checked;
												if (checked) draftName = newPresetName();
												setOverwrite(checked);
												setNewPresetName(checked ? preset().name : draftName);
											}}
										/>
										{t("presetManager.overwriteSelected", {
											name: preset().name,
										})}
									</Label>
								)}
							</Show>
							<FormError message={saveError()} />
							<DialogFooter>
								<Button
									class="min-h-11 sm:min-h-9"
									disabled={isSaving()}
									onClick={requestCloseSaveDialog}
									type="button"
									variant="outline"
								>
									{t("actions.cancel")}
								</Button>
								<Button
									aria-busy={isSaving()}
									class="min-h-11 sm:min-h-9"
									disabled={isSaving() || !newPresetName().trim()}
									type="submit"
								>
									{isSaving() ? t("status.saving") : t("actions.save")}
								</Button>
							</DialogFooter>
						</form>
					</DialogContent>
				</Dialog>

				<AlertDialog
					onOpenChange={setConfirmSaveDiscard}
					open={isSaveDialogOpen() && confirmSaveDiscard()}
				>
					<AlertDialogContent class="workspace-theme rounded-lg sm:max-w-dialog-xs">
						<AlertDialogHeader>
							<AlertDialogTitle>
								{t("relationsEditor.discardChanges")}
							</AlertDialogTitle>
							<AlertDialogDescription>
								{t("presetManager.unsavedChangesDescription")}
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel class="min-h-11 sm:min-h-9">
								{t("configScreen.keepEditing")}
							</AlertDialogCancel>
							<AlertDialogAction
								class="min-h-11 sm:min-h-9"
								onClick={() => {
									setConfirmSaveDiscard(false);
									setNewPresetName("");
									setSaveError(null);
									setIsSaveDialogOpen(false);
								}}
								variant="destructive"
							>
								{t("actions.discard")}
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>

				<Show when={selectedPresetId()}>
					<Button
						aria-label={t("actions.deletePreset")}
						class="size-11 shrink-0 border-destructive/40 text-destructive hover:bg-destructive hover:text-destructive-foreground sm:size-9"
						disabled={isDeleting()}
						onClick={() => confirmDelete(Number(selectedPresetId()))}
						size="icon"
						title={t("actions.deletePreset")}
						variant="outline"
					>
						<Trash2 aria-hidden="true" class="size-4" />
					</Button>
				</Show>
			</div>
		</div>
	);
	return (
		<Show when={presets()}>
			{(availablePresets) => {
				createEffect(
					() => {
						const state = currentState();
						if (state.activePresetId !== null) return;
						const condition = normalizeSearchCondition(
							getSearchConditionFromState(state),
						);
						return availablePresets().find((preset) =>
							deepEqual(normalizeSearchCondition(preset.value), condition),
						)?.id;
					},
					(matchingPresetId) => {
						if (matchingPresetId === undefined) return;
						updateState((draft) => {
							draft.activePresetId = matchingPresetId;
						});
					},
				);
				return renderControls();
			}}
		</Show>
	);
}
