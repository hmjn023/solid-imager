import type {
	RelationTarget,
	RelationSelection,
} from "../media/bulk-relations";
export type {
	RelationTarget,
	RelationSelection,
} from "../media/bulk-relations";
import type { JSX } from "@solidjs/web";
import { t } from "@solid-imager/i18n";
import { ServerBatchStatus } from "./manager/job-status";
import { AuthorManagementPanel } from "./manager/authors";
import type { AuthorManagementActions } from "./manager/authors.types";
import {
	createEffect,
	createMemo,
	createSignal,
	Match,
	onSettled,
	Show,
	Switch,
} from "solid-js";
import {
	EmptyState,
	ErrorState,
	OfflineState,
	QueryStatus,
	RetryButton,
} from "../primitives/async-state";
import { Button } from "../primitives/button";
import type { UseManagerPageResult } from "../hooks/use-manager-page";
import {
	MANAGEMENT_CONTENT_PADDING,
	ManagementHeader,
	ManagementScreen,
	ManagementScrollArea,
} from "../workspace/management-layout";
import { BatchToolPanel } from "./manager/batch-tools";
import {
	consumePendingManagerCategory,
	subscribeManagerCategoryRequests,
} from "./manager/category-link";
import { DataTransferPanel } from "./manager/data-transfer";
import { ManagerDialogs } from "./manager/dialogs";
import { DuplicateToolPanel } from "./manager/duplicates";
import { EntityTablePanel, ManagerTableSkeleton } from "./manager/entity-panel";
import {
	type ManagerCategoryCounts,
	ManagerCategoryNavigation,
} from "./manager/navigation";
import {
	TagDictionaryPanel,
	type TagDictionaryActions,
} from "./manager/tag-dictionary";
import { ThumbnailWarmupPanel } from "./manager/thumbnail";
import {
	CharacterClusteringReviewPanel,
	type CharacterClusteringReviewActions,
} from "./manager/character-clustering";
import type {
	DuplicateToolActions,
	ManagerCategoryValue,
	ManagerTransferActions,
} from "./manager/types";
import { categoryLabel, isCrudCategory, singularLabel } from "./manager/utils";

export type {
	ManagerTransferActions,
	ManagerTransferFormat,
} from "./manager/types";

/** Renders the selected management tool and shows active server batches, including runs started by other clients. */
export function ManagerScreen(props: {
	openReview: () => void;
	onSelectMedia: (target: RelationSelection) => void;
	returnEntity?: RelationTarget;
	returnToReview?: boolean;
	manager: UseManagerPageResult;
	renderPresets?: () => JSX.Element;
	openPresets?: boolean;
	transferActions?: ManagerTransferActions;
	authorActions?: AuthorManagementActions;
	clusteringActions?: CharacterClusteringReviewActions;
	tagDictionaryActions?: TagDictionaryActions;
	duplicateActions?: DuplicateToolActions;
}) {
	const [query, setQuery] = createSignal("");
	const [selectedId, setSelectedId] = createSignal<string | null>(null);
	const [activeCategory, setActiveCategory] =
		createSignal<ManagerCategoryValue>("projects");
	const categoryCounts = createMemo<ManagerCategoryCounts>(() => {
		const states = props.manager.queryStates();
		const counts: ManagerCategoryCounts = {};
		if (states.projects.data) counts.projects = states.projects.data.length;
		if (states.ips.data) counts.ips = states.ips.data.length;
		if (states.characters.data) {
			counts.characters = states.characters.data.length;
		}
		return counts;
	});
	onSettled(() => {
		const pending = consumePendingManagerCategory();
		if (props.openPresets) {
			changeCategory("generationPresets");
		} else if (pending) {
			changeCategory(pending);
		} else if (props.returnEntity) {
			changeCategory(
				props.returnEntity.kind === "tags"
					? "tagDictionary"
					: props.returnEntity.kind,
			);
			setSelectedId(props.returnEntity.id);
		} else if (props.returnToReview) {
			setActiveCategory("regionReview");
		} else {
			try {
				if (
					sessionStorage.getItem("solid-imager:manager:tag-dictionary-open") ===
					"1"
				) {
					setActiveCategory("tagDictionary");
				} else if (
					sessionStorage.getItem("solid-imager:manager:clustering-open") === "1"
				) {
					setActiveCategory("clustering");
				}
			} catch {
				// Storage can be disabled.
			}
		}
	});
	subscribeManagerCategoryRequests((category) => changeCategory(category));
	createEffect(
		() => props.manager.activeTab(),
		(tab, previous) => {
			if (previous !== undefined || tab !== "projects") setActiveCategory(tab);
		},
	);
	const activeQueryState = () => {
		const states = props.manager.queryStates();
		switch (activeCategory()) {
			case "projects":
				return states.projects;
			case "ips":
				return states.ips;
			case "characters":
				return states.characters;
			default:
				return states.sources;
		}
	};
	const canRenderContent = () =>
		activeQueryState().phase === "data" ||
		(activeQueryState().phase === "empty" && !isCrudCategory(activeCategory()));
	const changeCategory = (value: ManagerCategoryValue, preview = false) => {
		if (value === "regionReview") {
			if (preview) setActiveCategory(value);
			else props.openReview();
			return;
		}
		setQuery("");
		setSelectedId(null);
		setActiveCategory(value);
		try {
			if (typeof sessionStorage !== "undefined") {
				sessionStorage.setItem(
					"solid-imager:manager:clustering-open",
					value === "clustering" ? "1" : "0",
				);
				sessionStorage.setItem(
					"solid-imager:manager:tag-dictionary-open",
					value === "tagDictionary" ? "1" : "0",
				);
			}
		} catch {
			/* Storage can be disabled. */
		}
		if (
			value !== "generationPresets" &&
			value !== "transfer" &&
			value !== "authors" &&
			value !== "clustering" &&
			value !== "tagDictionary"
		)
			props.manager.setActiveTab(value);
	};

	const [scrollRoot, setScrollRoot] = createSignal<HTMLDivElement>();
	return (
		<ManagementScreen
			header={
				<ManagementHeader
					description={t(
						"managerScreen.manageClassificationDataAndSubmitBatchJobs",
					)}
					title={t("navigation.manager")}
				/>
			}
		>
			<ManagementScrollArea
				ref={setScrollRoot}
				class="@container/manager scroll-pt-24 @3xl/manager:scroll-pt-0"
			>
				<div
					class={`top-0 z-10 min-w-0 border-border border-b bg-background/95 px-3 py-2.5 backdrop-blur-sm @3xl/manager:hidden sm:px-4 ${activeCategory() === "generationPresets" ? "" : "sticky"}`}
				>
					<ManagerCategoryNavigation
						showPresets={!!props.renderPresets}
						active={activeCategory()}
						compact
						counts={categoryCounts()}
						onChange={changeCategory}
					/>
				</div>
				<div
					class={`flex w-full min-w-0 flex-col gap-6 @3xl/manager:flex-row @5xl/manager:gap-8 ${MANAGEMENT_CONTENT_PADDING}`}
				>
					<ManagerCategoryNavigation
						showPresets={!!props.renderPresets}
						active={activeCategory()}
						counts={categoryCounts()}
						onChange={changeCategory}
					/>

					<div class="min-w-0 flex-1">
						<Show when={props.manager.activeBatchesFailed()}>
							<ErrorState
								title={t("managerScreen.couldNotLoadActiveBatches")}
								onRetry={props.manager.retryActiveBatches}
							/>
						</Show>
						<ServerBatchStatus
							manager={props.manager}
							jobs={props.manager
								.activeBatches()
								.filter(
									(job) =>
										job.id !== props.manager.displayedJobId() ||
										!["thumbnails", "vectors", "tagging"].includes(
											activeCategory(),
										),
								)}
						/>
						<Show when={activeCategory() === "regionReview"}>
							<section class="space-y-3">
								<h2 class="text-lg font-semibold">{t("review.title")}</h2>
								<p class="text-sm text-muted-foreground">
									{t("review.navigationDescription")}
								</p>
								<Button
									class="max-w-full whitespace-normal"
									onClick={props.openReview}
								>
									{t("review.open")}
								</Button>
							</section>
						</Show>
						<Show when={activeCategory() === "generationPresets"}>
							{props.renderPresets?.()}
						</Show>
						<Show when={activeCategory() === "authors"}>
							<Show
								when={props.authorActions}
								fallback={
									<ErrorState
										title={t("managerScreen.authorManagementIsUnavailable")}
									/>
								}
							>
								{(actions) => (
									<AuthorManagementPanel
										actions={actions()}
										sources={props.manager
											.sources()
											.flatMap((source) =>
												source.id ? [{ id: source.id, name: source.name }] : [],
											)}
									/>
								)}
							</Show>
						</Show>
						<Show when={activeCategory() === "clustering"}>
							<Show
								keyed
								when={props.clusteringActions}
								fallback={
									<ErrorState
										title={t("managerScreen.clusteringResultsAreUnavailable")}
									/>
								}
							>
								{(actions) => (
									<CharacterClusteringReviewPanel
										actions={actions}
										scrollRoot={scrollRoot}
									/>
								)}
							</Show>
						</Show>
						<Show
							keyed
							when={
								activeCategory() === "tagDictionary" &&
								props.tagDictionaryActions
							}
						>
							{(actions) => (
								<TagDictionaryPanel
									actions={actions}
									onSelectMedia={props.onSelectMedia}
									selectedTag={
										props.returnEntity?.kind === "tags"
											? props.returnEntity
											: undefined
									}
								/>
							)}
						</Show>
						<Show
							when={
								activeCategory() !== "regionReview" &&
								activeCategory() !== "generationPresets" &&
								activeCategory() !== "authors" &&
								activeCategory() !== "clustering" &&
								activeCategory() !== "tagDictionary"
							}
						>
							<QueryStatus
								class="mb-3"
								fetchState={activeQueryState().fetchState}
								hasData={activeQueryState().data !== undefined}
								hideWhenIdle
								offlineLabel={t(
									"managerScreen.offlineShowingSavedManagementData",
								)}
								updatingLabel={t("managerScreen.updatingManagementData")}
							/>

							<Switch>
								<Match when={activeQueryState().phase === "pending"}>
									<ManagerTableSkeleton />
								</Match>
								<Match when={activeQueryState().phase === "error"}>
									<ErrorState
										description={t("jobsScreen.checkYourConnectionAndTryAgain")}
										onRetry={props.manager.retryQueries}
										title={t("managerScreen.couldNotLoadManagementData")}
									/>
								</Match>
								<Match when={activeQueryState().phase === "offline"}>
									<OfflineState
										description={t(
											"managerScreen.retryHereWhenYourConnectionReturns",
										)}
										onRetry={props.manager.retryQueries}
									/>
								</Match>
							</Switch>

							<Show
								when={
									activeQueryState().phase === "empty" &&
									isCrudCategory(activeCategory())
								}
							>
								<EmptyState
									description={t(
										"managerScreen.createYourFirstItemToSeeItHere",
									)}
									title={t("managerScreen.noValueYet", {
										value0: String(categoryLabel(activeCategory())),
									})}
								>
									<Button onClick={props.manager.openCreateDialog}>
										{t("entityPanel.newValue", {
											value0: String(singularLabel(props.manager.activeTab())),
										})}
									</Button>
								</EmptyState>
							</Show>

							<Show when={canRenderContent()}>
								<Switch>
									<Match when={isCrudCategory(activeCategory())}>
										<Show
											when={
												props.manager.activeTab() !== "characters" ||
												(props.manager.queryStates().ips.phase !== "error" &&
													props.manager.queryStates().ips.phase !== "offline")
											}
										>
											<EntityTablePanel
												onSelectMedia={props.onSelectMedia}
												reopen={
													props.returnEntity?.id === selectedId() &&
													props.returnEntity?.kind === activeCategory()
												}
												manager={props.manager}
												onQueryChange={setQuery}
												onSelect={setSelectedId}
												query={query()}
												selectedId={selectedId()}
											/>
										</Show>
										<Show
											when={
												props.manager.activeTab() === "characters" &&
												(props.manager.queryStates().ips.phase === "error" ||
													props.manager.queryStates().ips.phase === "offline")
											}
										>
											<div class="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning-foreground/30 bg-warning text-warning-foreground p-3">
												<p class="text-xs">
													{t(
														"managerScreen.couldNotLoadIPOptionsYouCanStillUse",
													)}
												</p>
												<RetryButton
													class="h-11 sm:h-8 px-3 text-xs"
													label={t("managerScreen.reloadIPOptions")}
													onRetry={props.manager.retryQueries}
												/>
											</div>
											<EntityTablePanel
												onSelectMedia={props.onSelectMedia}
												reopen={
													props.returnEntity?.id === selectedId() &&
													props.returnEntity?.kind === activeCategory()
												}
												manager={props.manager}
												onQueryChange={setQuery}
												onSelect={setSelectedId}
												query={query()}
												selectedId={selectedId()}
											/>
										</Show>
									</Match>
									<Match when={activeCategory() === "tagging"}>
										<BatchToolPanel kind="tagging" manager={props.manager} />
									</Match>
									<Match when={activeCategory() === "vectors"}>
										<BatchToolPanel kind="vectors" manager={props.manager} />
									</Match>
									<Match when={activeCategory() === "thumbnails"}>
										<ThumbnailWarmupPanel manager={props.manager} />
									</Match>
									<Match when={activeCategory() === "duplicates"}>
										<DuplicateToolPanel
											actions={props.duplicateActions}
											manager={props.manager}
										/>
									</Match>
									<Match when={activeCategory() === "transfer"}>
										<Show
											fallback={
												<ErrorState
													description={t(
														"managerScreen.dataTransferActionsAreNotConfiguredForThisClient",
													)}
													title={t("managerScreen.dataTransferIsUnavailable")}
												/>
											}
											when={props.transferActions}
										>
											{(actions) => (
												<DataTransferPanel
													actions={actions()}
													manager={props.manager}
												/>
											)}
										</Show>
									</Match>
								</Switch>
							</Show>
						</Show>
					</div>
				</div>
			</ManagementScrollArea>

			<ManagerDialogs manager={props.manager} />
		</ManagementScreen>
	);
}
