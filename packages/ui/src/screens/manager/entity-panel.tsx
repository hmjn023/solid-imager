import type { RelationSelection } from "../../media/bulk-relations";
import { createMediaQuery } from "@solid-primitives/media";
import { t } from "@solid-imager/i18n";
import Pencil from "@lucide/solid/icons/pencil";
import Plus from "@lucide/solid/icons/plus";
import Search from "@lucide/solid/icons/search";
import Trash2 from "@lucide/solid/icons/trash";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	Show,
	untrack,
} from "solid-js";
import { EmptyState } from "../../primitives/async-state";
import { Button } from "../../primitives/button";
import type {
	ManagerEntity,
	UseManagerPageResult,
} from "../../hooks/use-manager-page";
import { Input } from "../../primitives/input";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "../../primitives/sheet";
import { LoadingRegion } from "../../primitives/skeleton";
import {
	Table,
	TableBody,
	TableCaption,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "../../primitives/table";
import { ManagerSectionHeader } from "./section-header";
import {
	categoryLabel,
	formatDate,
	isCharacter,
	isIp,
	singularLabel,
} from "./utils";

export function ManagerTableSkeleton(props: { label?: string }) {
	return (
		<LoadingRegion
			label={props.label ?? t("entityPanel.loadingManagementData")}
		>
			<div class="overflow-hidden rounded-md border border-border bg-card">
				<div class="h-9 motion-safe:animate-pulse bg-muted" />
				<For each={[1, 2, 3, 4, 5]}>
					{() => (
						<div class="grid h-14 grid-cols-entity-summary gap-4 border-border border-t px-4 py-3">
							<span class="rounded bg-muted" />
							<span class="rounded bg-muted" />
							<span class="rounded bg-muted" />
						</div>
					)}
				</For>
			</div>
		</LoadingRegion>
	);
}

function relationSummary(item: ManagerEntity): string {
	if (isCharacter(item)) {
		return item.ips.length > 0 ? item.ips.map((ip) => ip.name).join(", ") : "—";
	}
	if (isIp(item)) {
		return item.source || "—";
	}
	return "—";
}

function EntityInspectorBody(props: {
	item: ManagerEntity;
	manager: UseManagerPageResult;
	onActionComplete?: () => void;
	onPick: (item: ManagerEntity, unlink: boolean) => void;
}) {
	return (
		<>
			<p class="mt-2 text-xs leading-5 text-muted-foreground">
				{props.item.description || t("labels.noDescription")}
			</p>
			<dl class="mt-4 space-y-3 border-border border-y py-4 text-xs">
				<div class="grid grid-cols-label-field gap-3">
					<dt class="text-muted-foreground">{t("entityPanel.iD")}</dt>
					<dd class="break-all text-foreground">{props.item.id}</dd>
				</div>
				<div class="grid grid-cols-label-field gap-3">
					<dt class="text-muted-foreground">{t("jobsScreen.updated")}</dt>
					<dd class="text-foreground">{formatDate(props.item.updatedAt)}</dd>
				</div>
				<Show when={isCharacter(props.item) || isIp(props.item)}>
					<div class="grid grid-cols-label-field gap-3">
						<dt class="text-muted-foreground">
							{isCharacter(props.item) ? t("labels.ips") : t("labels.source")}
						</dt>
						<dd class="break-words text-foreground">
							{relationSummary(props.item)}
						</dd>
					</div>
				</Show>
				<div class="grid grid-cols-label-field gap-3">
					<dt class="text-muted-foreground">{t("configScreen.media")}</dt>
					<dd class="text-foreground">
						{props.item.mediaCount?.toLocaleString() ?? "—"}
					</dd>
				</div>
			</dl>
			<div class="mt-4 grid grid-cols-2 gap-2">
				<Button
					class="col-span-2"
					onClick={() => props.onPick(props.item, false)}
				>
					<Plus size={14} aria-hidden="true" />
					{t("relations.addMedia")}
				</Button>
				<Button
					class="col-span-2"
					variant="outline"
					disabled={props.item.mediaCount === 0}
					onClick={() => props.onPick(props.item, true)}
				>
					{t("relations.unlink")}
				</Button>
				<Button
					aria-label={t("entityPanel.editValue", {
						value0: String(props.item.name),
					})}
					onClick={() => {
						props.onActionComplete?.();
						props.manager.openEditDialog(props.item);
					}}
					variant="outline"
				>
					<Pencil aria-hidden="true" size={14} />
					{t("actions.edit")}
				</Button>
				<Button
					aria-label={t("entityPanel.deleteValue", {
						value0: String(props.item.name),
					})}
					class="text-destructive"
					onClick={() => {
						props.onActionComplete?.();
						props.manager.setItemToDelete(props.item);
						props.manager.setIsDeleteDialogOpen(true);
					}}
					variant="outline"
				>
					<Trash2 aria-hidden="true" size={14} />
					{t("actions.delete")}
				</Button>
			</div>
		</>
	);
}

function EntityInspector(props: {
	onPick: (item: ManagerEntity, unlink: boolean) => void;
	item: ManagerEntity;
	manager: UseManagerPageResult;
}) {
	const active = () => props.manager.activeTab();
	return (
		<aside
			aria-label={t("entityPanel.selectedItem")}
			class="hidden self-stretch border-border border-l bg-surface-subtle p-4 xl:block"
		>
			<p class="text-xs text-muted-foreground">
				{t("entityPanel.selectedValue", {
					value0: String(singularLabel(active())),
				})}
			</p>
			<h3 class="mt-1 break-words font-semibold text-base text-foreground">
				{props.item.name}
			</h3>
			<EntityInspectorBody
				onPick={props.onPick}
				item={props.item}
				manager={props.manager}
			/>
		</aside>
	);
}

export function EntityTablePanel(props: {
	manager: UseManagerPageResult;
	query: string;
	selectedId: string | null;
	onQueryChange: (value: string) => void;
	onSelect: (id: string) => void;
	onSelectMedia: (target: RelationSelection) => void;
	reopen?: boolean;
}) {
	const active = () => props.manager.activeTab();
	const [drawerOpen, setDrawerOpen] = createSignal(false);
	const pick = (item: ManagerEntity, unlink: boolean) => {
		const kind = active();
		if (kind !== "characters" && kind !== "ips" && kind !== "projects") return;
		setDrawerOpen(false);
		props.onSelectMedia({ kind, unlink, id: item.id, name: item.name });
	};
	const wide = createMediaQuery("(min-width: 80rem)");
	createEffect(
		createMemo(() => props.reopen),
		(reopen) => {
			if (reopen && !untrack(wide)) setDrawerOpen(true);
		},
	);
	createEffect(wide, (matches) => {
		if (matches) setDrawerOpen(false);
	});
	const items = createMemo(() => {
		const normalized = props.query.trim().toLocaleLowerCase();
		const activeItems = props.manager.getActiveItems();
		if (!normalized) return activeItems;
		return activeItems.filter((item) =>
			`${item.name} ${item.description ?? ""} ${relationSummary(item)}`
				.toLocaleLowerCase()
				.includes(normalized),
		);
	});
	const selectedItem = createMemo(
		() => items().find((item) => item.id === props.selectedId) ?? items()[0],
	);
	const handleRowSelect = (id: string) => {
		props.onSelect(id);
		if (!wide()) setDrawerOpen(true);
	};

	return (
		<div class="min-w-0">
			<ManagerSectionHeader
				actions={
					<Button
						class="w-full sm:w-auto"
						onClick={props.manager.openCreateDialog}
					>
						<Plus aria-hidden="true" size={15} />
						{t("entityPanel.newValue", { value0: singularLabel(active()) })}
					</Button>
				}
				class="mb-4"
				description={t("entityPanel.createReviewAndMaintainValue", {
					value0: String(categoryLabel(active()).toLowerCase()),
				})}
				title={categoryLabel(active())}
			/>

			<div class="grid min-w-0 gap-4 xl:grid-cols-manager-sidebar">
				<div class="min-w-0">
					<div class="relative mb-3">
						<Search
							aria-hidden="true"
							class="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
							size={15}
						/>
						<Input
							aria-label={t("relationsEditor.searchValue", {
								value0: String(categoryLabel(active())),
							})}
							class="bg-card pl-9 shadow-none"
							onInput={(event) =>
								props.onQueryChange(event.currentTarget.value)
							}
							placeholder={t("relationsEditor.searchValue2", {
								value0: String(categoryLabel(active()).toLowerCase()),
							})}
							value={props.query}
						/>
					</div>

					<Show
						fallback={
							<EmptyState
								description={t(
									"entityPanel.changeYourSearchConditionsOrCreateANewItem",
								)}
								title={t("entityPanel.noValueFound", {
									value0: String(categoryLabel(active())),
								})}
							>
								<Button onClick={props.manager.openCreateDialog}>
									{t("entityPanel.newValue", {
										value0: String(singularLabel(active())),
									})}
								</Button>
							</EmptyState>
						}
						when={items().length > 0}
					>
						<div class="overflow-hidden rounded-md border border-border bg-card">
							<Table class="min-w-table-standard border-collapse text-left text-sm">
								<TableCaption class="sr-only mt-0">
									{t("entityPanel.valueListValueItems", {
										value0: String(categoryLabel(active())),
										value1: String(items().length),
									})}
								</TableCaption>
								<TableHeader class="bg-muted text-xs text-muted-foreground">
									<TableRow class="hover:bg-transparent">
										<TableHead class="h-auto px-3 py-2 font-medium" scope="col">
											{t("labels.name")}
										</TableHead>
										<TableHead class="h-auto px-3 py-2 font-medium" scope="col">
											{t("labels.description")}
										</TableHead>
										<TableHead class="h-auto px-3 py-2 font-medium" scope="col">
											{active() === "characters"
												? t("labels.ips")
												: active() === "ips"
													? t("labels.source")
													: t("jobsScreen.status")}
										</TableHead>
										<TableHead class="h-auto px-3 py-2 font-medium" scope="col">
											{t("configScreen.media")}
										</TableHead>
										<TableHead class="h-auto px-3 py-2 font-medium" scope="col">
											{t("jobsScreen.updated")}
										</TableHead>
										<TableHead
											class="h-auto px-3 py-2 text-right font-medium"
											scope="col"
										>
											{t("entityPanel.actions")}
										</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody class="divide-y divide-border">
									<For each={items()}>
										{(item) => {
											const selected = () => selectedItem()?.id === item.id;
											return (
												<TableRow
													class={
														selected()
															? "cursor-pointer bg-accent hover:bg-accent"
															: "cursor-pointer hover:bg-muted"
													}
													onClick={(event) => {
														if (event.target.closest("button, a")) return;
														handleRowSelect(item.id);
													}}
												>
													<TableHead
														class="h-auto p-0 font-normal text-foreground"
														scope="row"
													>
														<Button
															aria-label={item.name}
															aria-pressed={selected()}
															variant="ghost"
															class="min-h-12 w-full justify-start px-3 py-2 text-left focus-visible:ring-inset"
															onClick={() => handleRowSelect(item.id)}
															type="button"
														>
															<span class="block max-w-52 truncate">
																{item.name}
															</span>
														</Button>
													</TableHead>
													<TableCell class="max-w-dialog-reading px-3 py-2 text-xs text-muted-foreground">
														<span class="line-clamp-2">
															{item.description || t("labels.noDescription")}
														</span>
													</TableCell>
													<TableCell class="max-w-52 px-3 py-2 text-xs text-muted-foreground">
														<span class="block truncate">
															{active() === "projects"
																? t("jobsScreen.active")
																: relationSummary(item)}
														</span>
													</TableCell>
													<TableCell class="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
														{item.mediaCount?.toLocaleString() ?? "—"}
													</TableCell>
													<TableCell class="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
														{formatDate(item.updatedAt)}
													</TableCell>
													<TableCell class="px-3 py-2">
														<div class="flex justify-end gap-1">
															<Button
																aria-label={t("entityPanel.editValue", {
																	value0: String(item.name),
																})}
																class="size-11 p-0 sm:size-8"
																onClick={() =>
																	props.manager.openEditDialog(item)
																}
																size="icon"
																variant="ghost"
															>
																<Pencil aria-hidden="true" size={14} />
															</Button>
															<Button
																aria-label={t("entityPanel.deleteValue", {
																	value0: String(item.name),
																})}
																class="size-11 p-0 text-destructive sm:size-8"
																onClick={() => {
																	props.manager.setItemToDelete(item);
																	props.manager.setIsDeleteDialogOpen(true);
																}}
																size="icon"
																variant="ghost"
															>
																<Trash2 aria-hidden="true" size={14} />
															</Button>
														</div>
													</TableCell>
												</TableRow>
											);
										}}
									</For>
								</TableBody>
							</Table>
						</div>
						<p class="mt-2 text-xs text-muted-foreground" aria-live="polite">
							{t("charts.valueItems", {
								value0: String(items().length),
							})}
						</p>
					</Show>
				</div>

				<Show when={selectedItem()}>
					{(item) => (
						<EntityInspector
							onPick={pick}
							item={item()}
							manager={props.manager}
						/>
					)}
				</Show>
			</div>

			<Sheet
				open={drawerOpen() && Boolean(selectedItem())}
				onOpenChange={(open) => {
					if (!open) setDrawerOpen(false);
				}}
			>
				<SheetContent class="workspace-theme bg-surface-subtle p-4 sm:max-w-sm">
					<Show when={selectedItem()}>
						{(item) => (
							<>
								<SheetHeader class="text-left">
									<SheetDescription class="text-xs">
										{t("entityPanel.selectedValue", {
											value0: String(singularLabel(active())),
										})}
									</SheetDescription>
									<SheetTitle class="break-words">{item().name}</SheetTitle>
								</SheetHeader>
								<EntityInspectorBody
									item={item()}
									manager={props.manager}
									onPick={pick}
									onActionComplete={() => setDrawerOpen(false)}
								/>
							</>
						)}
					</Show>
				</SheetContent>
			</Sheet>
		</div>
	);
}
