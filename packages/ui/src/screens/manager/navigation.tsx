import { t } from "@solid-imager/i18n";
import { makeResizeObserver } from "@solid-primitives/resize-observer";
import ArrowDownUp from "@lucide/solid/icons/arrow-down-up";
import Bookmark from "@lucide/solid/icons/bookmark";
import Bot from "@lucide/solid/icons/bot";
import CopyCheck from "@lucide/solid/icons/copy-check";
import Folder from "@lucide/solid/icons/folder";
import Image from "@lucide/solid/icons/image";
import Library from "@lucide/solid/icons/library";
import Scan from "@lucide/solid/icons/scan";
import ScanFace from "@lucide/solid/icons/scan-face";
import BookOpen from "@lucide/solid/icons/book-open";
import Tags from "@lucide/solid/icons/tags";
import UserRound from "@lucide/solid/icons/user-round";
import { createEffect, createMemo, For, onSettled, Show } from "solid-js";
import { Binary, Sparkles } from "../../workspace/icons";
import { categoryButtonClass } from "../../workspace/management-layout";
import { MANAGER_CATEGORIES, type ManagerCategoryValue } from "./types";

type CategoryGroup = "Entities" | "Tools";
export type ManagerCategoryCounts = Partial<
	Record<ManagerCategoryValue, number>
>;

function ManagerCategoryIcon(props: { value: ManagerCategoryValue }) {
	switch (props.value) {
		case "projects":
			return <Folder aria-hidden="true" size={16} />;
		case "ips":
			return <Library aria-hidden="true" size={16} />;
		case "authors":
			return <UserRound aria-hidden="true" size={16} />;
		case "characters":
			return <ScanFace aria-hidden="true" size={16} />;
		case "regionReview":
			return <Scan aria-hidden="true" size={16} />;
		case "tagging":
			return <Bot aria-hidden="true" size={16} />;
		case "generationPresets":
			return <Bookmark aria-hidden="true" size={16} />;
		case "tagDictionary":
			return <BookOpen aria-hidden="true" size={16} />;
		case "tags":
			return <Tags aria-hidden="true" size={16} />;
		case "vectors":
			return <Binary aria-hidden="true" size={16} />;
		case "clustering":
			return <Sparkles aria-hidden="true" size={16} />;
		case "thumbnails":
			return <Image aria-hidden="true" size={16} />;
		case "duplicates":
			return <CopyCheck aria-hidden="true" size={16} />;
		case "transfer":
			return <ArrowDownUp aria-hidden="true" size={16} />;
	}
}

function groupForCategory(value: ManagerCategoryValue): CategoryGroup {
	return (
		MANAGER_CATEGORIES.find((category) => category.value === value)?.group ??
		"Entities"
	);
}

function CategoryCountBadge(props: { count: number; active: boolean }) {
	return (
		<span
			class={`inline-flex shrink-0 items-center justify-center rounded-full px-1.5 py-0.5 font-medium text-label-xs leading-none tabular-nums ${
				props.active
					? "bg-primary/15 text-primary"
					: "bg-muted text-muted-foreground"
			}`}
		>
			{props.count.toLocaleString()}
		</span>
	);
}

function CompactManagerNavigation(props: {
	showPresets?: boolean;
	active: ManagerCategoryValue;
	counts?: ManagerCategoryCounts;
	onChange: (value: ManagerCategoryValue, preview?: boolean) => void;
}) {
	const selectedGroup = () => groupForCategory(props.active);
	const last: Record<CategoryGroup, ManagerCategoryValue> = {
		Entities: "projects",
		Tools: "regionReview",
	};
	let chipsEl: HTMLDivElement | undefined;
	const scrollActiveChipIntoView = () => {
		const activeChip = chipsEl?.querySelector<HTMLButtonElement>(
			'[aria-current="page"]',
		);
		if (!chipsEl?.clientWidth || !activeChip) return;
		const bar = chipsEl.getBoundingClientRect();
		const chip = activeChip.getBoundingClientRect();
		if (chip.left < bar.left) chipsEl.scrollLeft += chip.left - bar.left;
		else if (chip.right > bar.right)
			chipsEl.scrollLeft += chip.right - bar.right;
	};
	createEffect(
		() => props.active,
		(active) => {
			last[groupForCategory(active)] = active;
			queueMicrotask(scrollActiveChipIntoView);
		},
	);
	const observer = makeResizeObserver(scrollActiveChipIntoView);
	onSettled(() => {
		if (chipsEl) observer.observe(chipsEl);
	});
	const visibleCategories = createMemo(() =>
		MANAGER_CATEGORIES.filter(
			(category) =>
				category.group === selectedGroup() &&
				(props.showPresets || category.value !== "generationPresets"),
		),
	);
	const groupCount = (group: CategoryGroup) =>
		MANAGER_CATEGORIES.filter(
			(category) =>
				category.group === group &&
				(props.showPresets || category.value !== "generationPresets"),
		).length;

	return (
		<nav aria-label={t("navigation.managerCategories")} class="space-y-2">
			<div class="flex items-center gap-1.5">
				<fieldset
					aria-label={t("manager.categoryGroupsLabel")}
					class="m-0 inline-flex min-w-0 flex-wrap rounded-md border border-border bg-muted/60 p-0.5"
				>
					<For each={["Entities", "Tools"] as const}>
						{(group) => {
							const isSelected = () => selectedGroup() === group;

							return (
								<button
									aria-pressed={isSelected() ? "true" : "false"}
									class={`inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-sm px-2 font-medium text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8 ${
										isSelected()
											? "bg-card text-foreground shadow-sm"
											: "text-muted-foreground hover:text-foreground"
									}`}
									onClick={() => {
										if (!isSelected()) props.onChange(last[group], true);
									}}
									type="button"
								>
									<span>
										{group === "Entities"
											? t("manager.dataManagementGroup")
											: t("manager.toolsGroup")}
									</span>
									<span class="rounded-full bg-muted px-1.5 py-0.5 text-label-xs leading-none tabular-nums text-muted-foreground">
										{groupCount(group)}
									</span>
								</button>
							);
						}}
					</For>
				</fieldset>
			</div>
			<div
				class="flex gap-1.5 overflow-x-auto overflow-y-hidden pb-0.5 scrollbar-none"
				ref={(el) => {
					chipsEl = el;
				}}
			>
				<For each={visibleCategories()}>
					{(category) => {
						const isActive = () => props.active === category.value;
						const count = () => props.counts?.[category.value];
						return (
							<button
								aria-current={isActive() ? "page" : undefined}
								class={`inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8 ${
									isActive()
										? "border-primary/40 bg-accent font-medium text-primary"
										: "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
								}`}
								onClick={() => props.onChange(category.value)}
								title={category.description}
								type="button"
							>
								<ManagerCategoryIcon value={category.value} />
								<span>{category.label}</span>
								<Show when={count() !== undefined}>
									<CategoryCountBadge
										active={isActive()}
										count={count() ?? 0}
									/>
								</Show>
							</button>
						);
					}}
				</For>
			</div>
		</nav>
	);
}

export function ManagerCategoryNavigation(props: {
	showPresets?: boolean;
	active: ManagerCategoryValue;
	compact?: boolean;
	counts?: ManagerCategoryCounts;
	onChange: (value: ManagerCategoryValue, preview?: boolean) => void;
}) {
	if (props.compact) {
		return (
			<CompactManagerNavigation
				showPresets={props.showPresets}
				active={props.active}
				counts={props.counts}
				onChange={props.onChange}
			/>
		);
	}

	return (
		<nav
			aria-label={t("navigation.managerCategories")}
			class="hidden @3xl/manager:sticky @3xl/manager:top-5 @3xl/manager:block @3xl/manager:w-52 @3xl/manager:shrink-0 @3xl/manager:self-start @3xl/manager:border-r @3xl/manager:border-border @3xl/manager:pr-4 @5xl/manager:w-60"
		>
			<div class="space-y-5">
				<For each={["Entities", "Tools"] as const}>
					{(group) => (
						<div>
							<p class="mb-1.5 px-2.5 font-medium text-xs text-muted-foreground">
								{group === "Entities"
									? t("manager.entitiesGroup")
									: t("manager.toolsGroup")}
							</p>
							<div class="space-y-0.5">
								<For
									each={MANAGER_CATEGORIES.filter(
										(category) =>
											category.group === group &&
											(props.showPresets ||
												category.value !== "generationPresets"),
									)}
								>
									{(category) => {
										const isActive = () => props.active === category.value;
										const count = () => props.counts?.[category.value];
										return (
											<button
												aria-current={isActive() ? "page" : undefined}
												class={`${categoryButtonClass(isActive())} items-start py-2`}
												onClick={() => props.onChange(category.value)}
												type="button"
											>
												<span class="mt-0.5 shrink-0">
													<ManagerCategoryIcon value={category.value} />
												</span>
												<span class="min-w-0 flex-1 text-left">
													<span class="flex items-center justify-between gap-2">
														<strong class="block break-words font-medium text-sm leading-snug">
															{category.label}
														</strong>
														<Show when={count() !== undefined}>
															<CategoryCountBadge
																active={isActive()}
																count={count() ?? 0}
															/>
														</Show>
													</span>
													<span class="mt-0.5 block line-clamp-2 text-label-sm leading-4 text-muted-foreground">
														{category.description}
													</span>
												</span>
											</button>
										);
									}}
								</For>
							</div>
						</div>
					)}
				</For>
			</div>
		</nav>
	);
}
