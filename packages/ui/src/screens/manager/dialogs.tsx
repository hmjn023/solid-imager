import { t } from "@solid-imager/i18n";
import { createMemo, createEffect, createSignal, For, Show } from "solid-js";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "../../primitives/alert-dialog";
import { Button } from "../../primitives/button";
import { EntityEditorDialog } from "../../entities/entity-editor-dialog";
import { EntityChecklist } from "../../entities/entity-checklist";
import {
	EntityAssignment,
	SelectedRelationItems,
} from "../../media/selected-relation-items";
import type { UseManagerPageResult } from "../../hooks/use-manager-page";
import { Input } from "../../primitives/input";
import { Label } from "../../primitives/label";
import { isCharacter, singularLabel } from "./utils";

function entityFormIsDirty(manager: UseManagerPageResult): boolean {
	const form = manager.formData();
	const editing = manager.editingItem();
	if (!editing) {
		return (
			form.name.trim().length > 0 ||
			form.description.trim().length > 0 ||
			(form.ipIds?.length ?? 0) > 0
		);
	}
	const originalIpIds = isCharacter(editing)
		? editing.ips.map((ip) => ip.id).sort()
		: [];
	const currentIpIds = [...(form.ipIds ?? [])].sort();
	return (
		form.name !== editing.name ||
		form.description !== (editing.description ?? "") ||
		originalIpIds.join("|") !== currentIpIds.join("|")
	);
}

export function ManagerDialogs(props: { manager: UseManagerPageResult }) {
	const characters = () => props.manager.activeTab() === "characters";
	const [query, setQuery] = createSignal("");
	createEffect(props.manager.isDialogOpen, (open) => {
		if (!open) setQuery("");
	});
	const selected = () => props.manager.formData().ipIds ?? [];
	function toggle(id: string, checked: boolean) {
		props.manager.setFormData((data) => ({
			...data,
			ipIds: checked
				? [...(data.ipIds ?? []), id]
				: (data.ipIds ?? []).filter((ip) => ip !== id),
		}));
	}

	const availableIps = createMemo(() => {
		const editing = props.manager.editingItem();
		const linkedIps = editing && isCharacter(editing) ? editing.ips : [];
		return [
			...new Map(
				[...linkedIps, ...props.manager.ips()].map((ip) => [ip.id, ip]),
			).values(),
		];
	});
	const save = () => void props.manager.handleSave();
	return (
		<>
			<EntityEditorDialog
				open={props.manager.isDialogOpen()}
				size={characters() ? "picker" : "form"}
				title={t(
					props.manager.editingItem()
						? "manager.editTitle"
						: "manager.createTitle",
					{ item: singularLabel(props.manager.activeTab()) },
				)}
				description={
					props.manager.editingItem()
						? t("dialogs.updateThisItemWithoutLeavingTheManagerContext")
						: t("dialogs.addANewItemToTheCurrentCategory")
				}
				discardTitle={t("dialogs.discardUnsavedChanges")}
				discardDescription={t("dialogs.theChangesInThisFormHaveNotBeenSaved")}
				dirty={entityFormIsDirty(props.manager)}
				busy={props.manager.isSavingEntity()}
				error={props.manager.entitySaveError()}
				formId="manager-entity"
				submitLabel={
					props.manager.isSavingEntity()
						? t("status.saving")
						: t("actions.save")
				}
				onSubmit={save}
				onClose={() => {
					props.manager.setIsDialogOpen(false);
				}}
			>
				{() => (
					<div class="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
						<form
							id="manager-entity"
							class="grid min-w-0 shrink-0 gap-3 px-4 pb-5 sm:px-5 sm:grid-cols-2"
							onSubmit={(event) => {
								event.preventDefault();
								save();
							}}
						>
							<div class="space-y-1.5">
								<Label for="manager-entity-name">{t("labels.name")}</Label>
								<Input
									id="manager-entity-name"
									name="name"
									required
									pattern={".*\\S.*"}
									disabled={props.manager.isSavingEntity()}
									onInvalid={(event) =>
										event.currentTarget.setCustomValidity(
											t("form.nameRequired"),
										)
									}
									onInput={(event) => {
										event.currentTarget.setCustomValidity("");
										props.manager.setFormData({
											...props.manager.formData(),
											name: event.currentTarget.value,
										});
									}}
									value={props.manager.formData().name}
								/>
							</div>
							<div class="space-y-1.5">
								<Label for="manager-entity-description">
									{t("labels.description")}
								</Label>
								<Input
									id="manager-entity-description"
									name="description"
									disabled={props.manager.isSavingEntity()}
									onInput={(event) =>
										props.manager.setFormData({
											...props.manager.formData(),
											description: event.currentTarget.value,
										})
									}
									value={props.manager.formData().description}
								/>
							</div>
							<Show when={props.manager.editingItem()} keyed>
								{(item) => (
									<p class="sm:col-span-2 text-xs text-muted-foreground break-all">
										<Show when={"source" in item && item.source} keyed>
											{(source) => (
												<span class="block">
													{t("labels.source")}{" "}
													{source === "manual" ? t("regions.manual") : source}
												</span>
											)}
										</Show>
										{t("entityPanel.iD")} {item.id}
									</p>
								)}
							</Show>
						</form>
						<Show when={characters()}>
							<EntityAssignment
								selection={
									<SelectedRelationItems
										items={availableIps().filter((item) =>
											selected().includes(item.id),
										)}
										disabled={props.manager.isSavingEntity()}
										onRemove={(id) => toggle(id, false)}
									/>
								}
							>
								<h3 class="text-sm font-semibold">{t("labels.ips")}</h3>
								<EntityChecklist
									label={t("relationsEditor.searchIps")}
									placeholder={t("relationsEditor.searchIps")}
									items={availableIps()}
									query={query()}
									onQuery={setQuery}
									disabled={props.manager.isSavingEntity()}
									empty={t(
										query().trim()
											? "relationsEditor.noMatches"
											: "relationsEditor.noIps",
									)}
									checked={(item) => selected().includes(item.id)}
									toggle={(item, checked) => toggle(item.id, checked)}
								/>
							</EntityAssignment>
						</Show>
					</div>
				)}
			</EntityEditorDialog>
			<AlertDialog
				onOpenChange={(open) => {
					if (!open && !props.manager.isDeletingEntity()) {
						props.manager.setIsDeleteDialogOpen(false);
					}
				}}
				open={props.manager.isDeleteDialogOpen()}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("dialogs.deleteThisItem")}</AlertDialogTitle>
						<AlertDialogDescription>
							{props.manager.activeTab() === "tags"
								? t("entityPanel.deleteTag", {
										name: props.manager.itemToDelete()?.name ?? "",
									})
								: t("dialogs.thisPermanentlyDeletesValueValue", {
										value1: String(
											props.manager.itemToDelete()?.name ??
												t("dialogs.theItem"),
										),
									})}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={props.manager.isDeletingEntity()}>
							{t("actions.cancel")}
						</AlertDialogCancel>
						<AlertDialogAction
							aria-busy={props.manager.isDeletingEntity()}
							disabled={props.manager.isDeletingEntity()}
							variant="destructive"
							onClick={(event) => {
								event.preventDefault();
								void props.manager.handleConfirmDelete();
							}}
						>
							{props.manager.isDeletingEntity()
								? t("status.deleting")
								: t("actions.delete")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			<AlertDialog
				onOpenChange={(open) => {
					if (!open && !props.manager.isDeletingDuplicates()) {
						props.manager.setIsDuplicateDeleteDialogOpen(false);
					}
				}}
				open={props.manager.isDuplicateDeleteDialogOpen()}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{t("dialogs.deleteDuplicateMedia")}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{t("dialogs.thisPermanentlyDeletesValueValueMediaItems", {
								value1: String(props.manager.duplicatesToDelete().length),
							})}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<div class="max-h-48 overflow-y-auto overscroll-contain text-sm">
						<For each={props.manager.duplicatesToDelete()}>
							{(item) => (
								<div class="truncate border-border border-b py-1 text-muted-foreground">
									{item.sourceName} / {item.fileName}
								</div>
							)}
						</For>
					</div>
					<AlertDialogFooter>
						<AlertDialogCancel
							class="min-h-11 sm:min-h-9"
							disabled={props.manager.isDeletingDuplicates()}
						>
							{t("actions.cancel")}
						</AlertDialogCancel>
						<Button
							aria-busy={props.manager.isDeletingDuplicates()}
							class="min-h-11 sm:min-h-9"
							variant="destructive"
							disabled={
								props.manager.isDeletingDuplicates() ||
								props.manager.duplicatesToDelete().length === 0
							}
							onClick={() => {
								void props.manager.handleConfirmDeleteDuplicates();
							}}
						>
							{props.manager.isDeletingDuplicates()
								? t("status.deleting")
								: t("duplicates.deleteValue", {
										value0: String(props.manager.duplicatesToDelete().length),
									})}
						</Button>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}
