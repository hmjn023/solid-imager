import { LoadingRegion } from "../../primitives/skeleton";
import type {
	ManagerCrudEntityType,
	ManagerEntity,
} from "../../hooks/use-manager-page";
import { isCharacter, isIp, categoryLabel, singularLabel } from "./utils";
import { getLocale, t } from "@solid-imager/i18n";
import ChevronLeft from "@lucide/solid/icons/chevron-left";
import ChevronRight from "@lucide/solid/icons/chevron-right";
import Images from "@lucide/solid/icons/images";
import Plus from "@lucide/solid/icons/plus";
import {
	createMemo,
	createSignal,
	createUniqueId,
	For,
	onSettled,
	Show,
	untrack,
} from "solid-js";
import { EntityCollectionItem } from "../../entities/entity-collection-item";
import {
	entityMatcher,
	entitySearchFields,
} from "../../entities/entity-options";
import { EntityPicker } from "../../entities/entity-picker";
import type { UseManagerPageResult } from "../../hooks/use-manager-page";
import type { EntityCoverActions } from "../../hooks/use-manager-screen-adapter";
import type {
	RelationSelection,
	RelationTarget,
} from "../../media/bulk-relations";
import { Button } from "../../primitives/button";
import {
	DropdownMenuItem,
	DropdownMenuSeparator,
} from "../../primitives/dropdown-menu";
import { Input } from "../../primitives/input";
import { UI_STORAGE_KEYS } from "../../shared/ui-storage";
import { CollectionViewSwitch } from "../../workspace/collection-view-switch";
import {
	EntityImage,
	createCovers,
	CoverDialog,
	coverTarget,
} from "./entity-cover";
import { formatDate } from "./utils";

const PAGE_SIZE = 60;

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

const viewKeys = {
	characters: UI_STORAGE_KEYS.characterViewMode,
	projects: UI_STORAGE_KEYS.projectViewMode,
	ips: UI_STORAGE_KEYS.ipViewMode,
	tags: UI_STORAGE_KEYS.tagViewMode,
};
function secondaryText(item: ManagerEntity) {
	if (isCharacter(item))
		return (
			item.ips.map((ip) => ip.name).join(" / ") || t("characterPanel.noIp")
		);
	if ("attribute" in item && item.attribute) return item.attribute;
	if ("source" in item)
		return item.source === "manual" ? t("regions.manual") : item.source;
	return item.description || t("labels.noDescription");
}
export function EntityPanel(props: {
	kind: ManagerCrudEntityType;
	manager: UseManagerPageResult;
	actions: EntityCoverActions;
	onViewMedia: (target: RelationTarget) => void;
	onSelectMedia: (target: RelationSelection) => void;
	returnId: string | null;
	scrollRoot?: HTMLElement;
}) {
	const defaultView = () => (props.kind === "tags" ? "list" : "grid");
	const [view, setView] = createSignal<"grid" | "list">(untrack(defaultView));
	const searchLabel = () =>
		t(
			props.kind === "characters"
				? "characterPanel.search"
				: props.kind === "tags"
					? "entityPanel.tagSearch"
					: "entityPanel.search",
		);
	const [query, setQuery] = createSignal("");
	const [filter, setFilter] = createSignal("");
	const [order, setOrder] = createSignal("recent");
	const [choosing, setChoosing] = createSignal<ManagerEntity>();
	const items = () => props.manager.getActiveItems();
	const indexed = createMemo(() =>
		items().map((item) => {
			const fields = entitySearchFields(item);
			const extra =
				"attribute" in item
					? item.attribute
					: isCharacter(item) && item.ips.length
						? item.description
						: "";
			return {
				item,
				name: fields.name,
				detail: extra
					? fields.detail + " " + extra.normalize("NFKC").toLowerCase()
					: fields.detail,
				created: new Date(item.createdAt).getTime(),
			};
		}),
	);
	const filtered = createMemo(() => {
		const match = entityMatcher(query());
		const selection = filter();
		const sort = order();
		const collator = new Intl.Collator(getLocale(), { numeric: true });
		return indexed()
			.filter((row) => {
				if (!match(row)) return false;
				if (!selection) return true;
				return isCharacter(row.item)
					? row.item.ips.some((ip) => ip.id === selection)
					: Boolean(row.item.mediaCount) === (selection === "linked");
			})
			.sort((a, b) => {
				if (sort === "name")
					return (
						collator.compare(a.name, b.name) ||
						a.item.id.localeCompare(b.item.id)
					);
				if (sort === "count" && a.item.mediaCount !== b.item.mediaCount)
					return (b.item.mediaCount ?? 0) - (a.item.mediaCount ?? 0);
				return b.created - a.created || b.item.id.localeCompare(a.item.id);
			})
			.map((row) => row.item);
	});
	const initial = untrack(() =>
		filtered().findIndex((item) => item.id === props.returnId),
	);
	const [index, setIndex] = createSignal(
		Math.max(0, Math.floor(initial / PAGE_SIZE)),
	);
	const pages = () => Math.max(1, Math.ceil(filtered().length / PAGE_SIZE));
	const page = () => Math.min(index(), pages() - 1);
	const visible = createMemo(() =>
		filtered().slice(page() * PAGE_SIZE, (page() + 1) * PAGE_SIZE),
	);
	const covers = createCovers(
		() => props.actions,
		() => ({
			kind: props.kind,
			targets: visible()
				.filter((item) => item.mediaCount !== 0)
				.map((item) => coverTarget(props.kind, item.id)),
		}),
	);
	const byId = createMemo(
		() => new Map(covers.images().map((image) => [image.entityId, image])),
	);
	const grid = () => view() === "grid";
	function go(next: number) {
		setIndex(next);
		if (props.scrollRoot?.scrollTop) props.scrollRoot.scrollTop = 0;
	}
	function switchView(next: string) {
		if (next !== "grid" && next !== "list") return;
		setView(next);
		go(page());
		try {
			localStorage.setItem(viewKeys[props.kind], next);
		} catch {
			// Preferences are optional.
		}
	}
	onSettled(() => {
		try {
			const saved = localStorage.getItem(viewKeys[props.kind]);
			if (saved === "list" || saved === "grid") setView(saved);
		} catch {
			// Retain the default for this category.
		}
		if (initial >= 0)
			requestAnimationFrame(() =>
				props.scrollRoot
					?.querySelectorAll<HTMLButtonElement>(
						"[data-entity-view] article > button",
					)
					[initial % PAGE_SIZE]?.focus(),
			);
	});

	const Pager = () => (
		<Show when={pages() > 1}>
			<div class="flex items-center justify-center gap-1 tabular-nums">
				<Button
					variant="ghost"
					size="icon"
					disabled={!page()}
					aria-label={t("jobsScreen.previousPage")}
					onClick={() => go(page() - 1)}
				>
					<ChevronLeft size={16} />
				</Button>
				<span class="text-xs text-muted-foreground whitespace-nowrap">
					{page() + 1} / {pages()}
				</span>
				<Button
					variant="ghost"
					size="icon"
					disabled={page() + 1 >= pages()}
					aria-label={t("jobsScreen.nextPage")}
					onClick={() => go(page() + 1)}
				>
					<ChevronRight size={16} />
				</Button>
			</div>
		</Show>
	);

	return (
		<section class="@container/entities min-w-0 text-sm">
			<div class="flex flex-wrap gap-2 items-center pb-3 @lg/entities:gap-3">
				<div class="mr-auto flex flex-col gap-x-3 @lg/entities:flex-row @lg/entities:items-center">
					<h2 class="text-base font-semibold">{categoryLabel(props.kind)}</h2>
					<output class="text-xs tabular-nums text-muted-foreground">
						{filtered().length === items().length
							? t("jobsScreen.targetCountSummary", {
									count: String(items().length),
								})
							: t("relationsEditor.matchCount", {
									count: String(filtered().length),
									total: String(items().length),
								})}
					</output>
				</div>
				<CollectionViewSwitch value={view()} onChange={switchView} />
				<Button
					aria-label={t("entityPanel.newValue", {
						value0: singularLabel(props.kind),
					})}
					onClick={props.manager.openCreateDialog}
				>
					<Plus />
					<span class="@max-[21rem]/entities:sr-only">
						{t("generation.new")}
					</span>
				</Button>
			</div>
			<search class="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 border-b bg-background pt-1 pb-3">
				<div class="flex basis-full min-w-0 items-center gap-2 @2xl/entities:flex-1">
					<Input
						type="search"
						class="flex-1"
						aria-label={searchLabel()}
						placeholder={searchLabel()}
						value={query()}
						onInput={(e) => {
							setQuery(e.currentTarget.value);
							go(0);
						}}
					/>
					<div class="@2xl/entities:hidden">
						<Pager />
					</div>
				</div>
				<div class="min-w-0 flex-1 @2xl/entities:max-w-64">
					<Show
						when={props.kind === "characters"}
						fallback={
							<select
								aria-label={t("entityPanel.association")}
								class="h-11 w-full min-w-0 rounded-md border border-input bg-card px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring sm:h-9"
								value={filter()}
								onChange={(e) => {
									setFilter(e.currentTarget.value);
									go(0);
								}}
							>
								<option value="">{t("entityPanel.all")}</option>
								<option value="linked">{t("entityPanel.linked")}</option>
								<option value="unlinked">{t("entityPanel.unlinked")}</option>
							</select>
						}
					>
						<EntityPicker
							hideLabel
							items={props.manager.ips()}
							value={filter()}
							onChange={(value) => {
								setFilter(value);
								go(0);
							}}
							label={t("labels.ips")}
							placeholder={t("characterPanel.allIps")}
						/>{" "}
					</Show>
				</div>
				<select
					aria-label={t("sortControls.sort")}
					class="h-11 max-w-full rounded-md border border-input bg-card px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring sm:h-9"
					value={order()}
					onChange={(e) => {
						setOrder(e.currentTarget.value);
						go(0);
					}}
				>
					<option value="recent">{t("entityPanel.recent")}</option>
					<option value="name">{t("entityPanel.name")}</option>
					<option value="count">{t("entityPanel.count")}</option>
				</select>
				<div class="@max-2xl/entities:hidden">
					<Pager />
				</div>
			</search>
			<Show when={covers.failed()}>
				<p class="mb-2 flex items-center justify-between gap-2" role="alert">
					{t("entityPanel.error")}
					<Button variant="outline" onClick={covers.reload}>
						{t("actions.retry")}
					</Button>
				</p>
			</Show>
			<Show when={!filtered().length}>
				<p class="rounded-lg border border-dashed p-6 text-center text-muted-foreground">
					{t("entityPanel.noValueFound", { value0: categoryLabel(props.kind) })}
					<Button
						variant="ghost"
						onClick={() => {
							setFilter("");
							setQuery("");
							go(0);
						}}
					>
						{t("generation.clearFilters")}
					</Button>
				</p>
			</Show>
			<div
				data-entity-view={view()}
				data-category={props.kind}
				class={
					grid()
						? "grid min-w-0 grid-cols-2 gap-3 @lg/entities:grid-cols-3 @2xl/entities:grid-cols-4 @3xl/entities:grid-cols-5 @6xl/entities:grid-cols-6"
						: "min-w-0 divide-y rounded-lg border empty:hidden"
				}
			>
				<For each={visible()}>
					{(item) => {
						const id = createUniqueId();
						const target: RelationTarget = {
							id: item.id,
							kind: props.kind,
							name: item.name,
							ips: isCharacter(item) ? item.ips : undefined,
						};
						const ips = isCharacter(item) ? item.ips : [];
						const detail = () => {
							const counts = props.manager.ipCharacterCounts();
							return counts && isIp(item)
								? t("entityPanel.characters", {
										count: String(counts.get(item.id) ?? 0),
									})
								: secondaryText(item);
						};
						const count = item.mediaCount?.toLocaleString() ?? "—";
						return (
							<EntityCollectionItem
								grid={grid()}
								name={item.name}
								describedBy={id}
								onEdit={() => props.manager.openEditDialog(item)}
								menuLabel={t("entityPanel.menu", { name: item.name })}
								menu={
									<>
										<DropdownMenuItem
											onSelect={() => props.manager.openEditDialog(item)}
										>
											{t("actions.edit")}
										</DropdownMenuItem>
										<DropdownMenuItem onSelect={() => setChoosing(item)}>
											{t("entityPanel.choose")}
										</DropdownMenuItem>
										<DropdownMenuSeparator />
										<DropdownMenuItem
											disabled={item.mediaCount === 0}
											onSelect={() => props.onViewMedia(target)}
										>
											{t("entityPanel.view")}
										</DropdownMenuItem>
										<DropdownMenuItem
											onSelect={() => props.onSelectMedia(target)}
										>
											{t("relations.addMedia")}
										</DropdownMenuItem>
										<DropdownMenuItem
											disabled={item.mediaCount === 0}
											onSelect={() =>
												props.onSelectMedia({ ...target, unlink: true })
											}
										>
											{t("relations.unlink")}
										</DropdownMenuItem>
										<DropdownMenuSeparator />
										<DropdownMenuItem
											variant="destructive"
											onSelect={() => {
												props.manager.setItemToDelete(item);
												props.manager.setIsDeleteDialogOpen(true);
											}}
										>
											{t("actions.delete")}
										</DropdownMenuItem>
									</>
								}
							>
								<EntityImage
									kind={props.kind}
									actions={props.actions}
									image={byId().get(item.id)}
									class={
										grid()
											? props.kind === "characters"
												? "aspect-square w-full rounded-t-lg"
												: "aspect-4/3 w-full rounded-t-lg"
											: "size-14 rounded-md"
									}
								/>
								<span
									id={id}
									class={
										grid()
											? "flex w-full min-w-0 flex-1 flex-col gap-1 p-2.5"
											: "flex min-w-0 flex-1 items-center gap-3"
									}
								>
									<span
										class={
											grid()
												? "font-semibold wrap-anywhere line-clamp-2"
												: "min-w-0 flex-1 font-semibold wrap-anywhere"
										}
										title={item.name}
									>
										{item.name}
										<Show when={!grid()}>
											<span
												class="mt-1 line-clamp-2 text-xs text-muted-foreground font-normal"
												title={detail()}
											>
												{detail()}
											</span>
										</Show>
									</span>
									<Show
										when={
											!grid() &&
											item.description &&
											item.description !== detail()
										}
									>
										<span class="hidden @2xl/entities:line-clamp-2 w-1/3 text-xs text-muted-foreground wrap-anywhere">
											{item.description}
										</span>
									</Show>
									<span
										class={
											grid()
												? "mt-auto flex items-center gap-2 text-muted-foreground text-xs"
												: "flex shrink-0 items-center gap-6 text-muted-foreground text-xs"
										}
									>
										<Show when={grid()}>
											<span class="min-w-0 flex-1 truncate" title={detail()}>
												{ips[0]?.name || detail()}
											</span>
											<Show when={ips.length > 1}>
												<span
													class="rounded-sm bg-muted px-1 text-muted-foreground tabular-nums"
													title={detail()}
												>
													+{ips.length - 1}
												</span>
											</Show>
										</Show>
										<span
											class="inline-flex items-center gap-1 tabular-nums"
											title={t("entityPanel.media", { count })}
										>
											<Images size={14} aria-hidden="true" />
											<span aria-hidden="true">{count}</span>
											<span class="sr-only">
												{t("entityPanel.media", { count })}
											</span>
										</span>
										<Show when={!grid()}>
											<span
												class="hidden @xl/entities:block text-end w-28"
												title={t("jobsScreen.updated")}
											>
												{formatDate(item.updatedAt)}
											</span>
										</Show>
									</span>
								</span>
							</EntityCollectionItem>
						);
					}}
				</For>
			</div>
			<div class="mt-3">
				<Pager />
			</div>
			<Show when={choosing()} keyed>
				{(item) => (
					<CoverDialog
						kind={props.kind}
						item={item}
						actions={props.actions}
						onClose={() => setChoosing(undefined)}
						onSave={covers.reload}
					/>
				)}
			</Show>
		</section>
	);
}
