import { invalidateTagLibrary } from "./invalidate-tag-library";
import { TAG_DICTIONARY_QUERY_KEY } from "../query-options/tags-query";
import type { Character } from "@solid-imager/core/characters";
import { getErrorMessage } from "@solid-imager/core/utils";
import { t } from "@solid-imager/i18n";
import type { QueryClient } from "@tanstack/solid-query";
import { type Accessor, createSignal, type Setter } from "solid-js";
import { toast } from "../primitives/toast";
import type {
	ManagerCrudEntityType,
	ManagerEntity,
	ManagerEntityType,
	ManagerFormData,
	ManagerPageMutationActions,
	ManagerPageQueryOptions,
} from "./manager-page.types";

function isCharacter(item: ManagerEntity): item is Character {
	return "ips" in item;
}

function resetForm(setFormData: Setter<ManagerFormData>) {
	setFormData({
		name: "",
		description: "",
		ipIds: [],
	});
}

function activeCrudTab(
	activeTab: ManagerEntityType,
): ManagerCrudEntityType | null {
	return activeTab === "tagging" ||
		activeTab === "vectors" ||
		activeTab === "thumbnails" ||
		activeTab === "duplicates"
		? null
		: activeTab;
}

export function createManagerEntityCrud(options: {
	activeTab: Accessor<ManagerEntityType>;
	actions: ManagerPageMutationActions;
	queryClient: QueryClient;
	queryOptions: ManagerPageQueryOptions;
}) {
	const { activeTab, actions, queryClient, queryOptions } = options;
	const [isDialogOpen, setIsDialogOpen] = createSignal(false);
	const [isDeleteDialogOpen, setIsDeleteDialogOpen] = createSignal(false);
	const [editingItem, setEditingItem] = createSignal<ManagerEntity | null>(
		null,
	);
	const [itemToDelete, setItemToDelete] = createSignal<ManagerEntity | null>(
		null,
	);
	const [formData, setFormData] = createSignal<ManagerFormData>({
		name: "",
		description: "",
		ipIds: [],
	});
	const [isSavingEntity, setIsSavingEntity] = createSignal(false);
	const [isDeletingEntity, setIsDeletingEntity] = createSignal(false);
	const [entitySaveError, setEntitySaveError] = createSignal<string | null>(
		null,
	);

	const invalidateActive = (tab = activeCrudTab(activeTab())) => {
		if (tab === "tags") {
			void queryClient.invalidateQueries({
				queryKey: TAG_DICTIONARY_QUERY_KEY,
			});
			invalidateTagLibrary(queryClient);
			return;
		}
		if (tab === "ips")
			void queryClient.invalidateQueries({
				queryKey: queryOptions.characters().queryKey,
			});
		if (tab) {
			const option = queryOptions[tab]();
			void queryClient.invalidateQueries({ queryKey: option.queryKey });
		}
	};

	const openCreateDialog = () => {
		setEntitySaveError(null);
		setEditingItem(null);
		resetForm(setFormData);
		setIsDialogOpen(true);
	};

	const openEditDialog = (item: ManagerEntity) => {
		setEntitySaveError(null);
		setEditingItem(item);
		setFormData({
			name: item.name,
			description: item.description || "",
			ipIds: isCharacter(item) ? item.ips.map((ip) => ip.id) : [],
		});
		setIsDialogOpen(true);
	};

	const handleSave = async () => {
		const tab = activeCrudTab(activeTab());
		const data = formData();
		const current = editingItem();
		if (!tab || isSavingEntity() || !data.name.trim()) return;

		setIsSavingEntity(true);
		setEntitySaveError(null);
		try {
			switch (tab) {
				case "tags":
					if (current) await actions.updateTag(current.id, data);
					else await actions.createTag(data);
					break;
				case "projects":
					if (current) await actions.updateProject(current.id, data);
					else await actions.createProject(data);
					break;
				case "ips":
					if (current) await actions.updateIp(current.id, data);
					else await actions.createIp(data);
					break;
				case "characters":
					if (current) await actions.updateCharacter(current.id, data);
					else await actions.createCharacter(data);
					break;
			}

			invalidateActive(tab);
			setIsDialogOpen(false);
			setEditingItem(null);
			resetForm(setFormData);
		} catch (error) {
			setEntitySaveError(
				t("useManagerPage.failedToSaveValue", {
					value0: String(getErrorMessage(error)),
				}),
			);
		} finally {
			setIsSavingEntity(false);
		}
	};

	const handleConfirmDelete = async () => {
		const item = itemToDelete();
		if (!item || isDeletingEntity()) {
			return;
		}

		setIsDeletingEntity(true);
		try {
			if (activeTab() === "tags") {
				await actions.deleteTag(item.id);
			} else if (activeTab() === "projects") {
				await actions.deleteProject(item.id);
			} else if (activeTab() === "ips") {
				await actions.deleteIp(item.id);
			} else if (activeTab() === "characters") {
				await actions.deleteCharacter(item.id);
			}
			invalidateActive();
			toast.success(t("useManagerPage.deletedSuccessfully"));
		} catch (error) {
			toast.error(
				t("useManagerPage.failedToDeleteValue", {
					value0: String(getErrorMessage(error)),
				}),
			);
		} finally {
			setIsDeletingEntity(false);
			setIsDeleteDialogOpen(false);
			setItemToDelete(null);
		}
	};

	return {
		isDialogOpen,
		setIsDialogOpen,
		isDeleteDialogOpen,
		setIsDeleteDialogOpen,
		editingItem,
		itemToDelete,
		setItemToDelete,
		formData,
		setFormData,
		isSavingEntity,
		isDeletingEntity,
		entitySaveError,
		openCreateDialog,
		openEditDialog,
		handleSave,
		handleConfirmDelete,
	};
}
