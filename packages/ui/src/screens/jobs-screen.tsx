import { ReactiveSet } from "@solid-primitives/set";
import Clock3 from "@lucide/solid/icons/clock-3";
import RefreshCw from "@lucide/solid/icons/refresh-cw";
import type {
	JobDto,
	JobListRequest,
	JobListResponse,
} from "@solid-imager/core/jobs";
import { t } from "@solid-imager/i18n";
import {
	type Accessor,
	createEffect,
	createMemo,
	onSettled,
	untrack,
	createSignal,
	createUniqueId,
	For,
	Match,
	Show,
	Switch,
} from "solid-js";
import {
	EmptyState,
	ErrorState,
	OfflineState,
} from "../primitives/async-state";
import { Sheet, SheetContent, SheetTitle } from "../primitives/sheet";
import { LoadingRegion, Skeleton } from "../primitives/skeleton";
import { Button } from "../primitives/button";
import type { useJobInspection } from "../hooks/use-job-inspection";
import type { QueryUiState } from "../shared/query-state";
import { Tabs, TabsList, TabsTrigger } from "../primitives/tabs";
import type { BuildThumbnailUrlArgs } from "../media/thumbnail-source";
import {
	CategoryLabel,
	MANAGEMENT_CONTENT_PADDING,
	ManagementScreen,
	ManagementScrollArea,
} from "../workspace/management-layout";
import { JobsBulkActions } from "./jobs/jobs-bulk-actions";
import { JobsFilterControls } from "./jobs/jobs-filter-controls";
import {
	JOB_FILTERS,
	type JobBulkAction,
	type LoadTargets,
} from "./jobs/jobs-filters";
import { JobsInspector } from "./jobs/jobs-inspector";
import { JobsLoadMore } from "./jobs/jobs-load-more";
import { JobsTable, JobsTableSkeleton } from "./jobs/jobs-table";
import {
	canSelectJob,
	getRetryableJobIds,
	toggleAllJobSelection,
	toggleJobSelection,
} from "./jobs-selection";

import {
	MediaProcessingPanel,
	type ProcessingClient,
} from "./jobs/media-processing";
export type JobsScreenProps = {
	initialScrollTop?: number;
	onOpenMedia: (
		mediaSourceId: string,
		mediaId: string,
		jobId: string,
		scrollTop: number,
	) => void;
	processingClient?: ProcessingClient;
	loadTargets?: LoadTargets;
	onUploadTarget?: (
		sourceId: string,
		reservationId: string,
		filename: string,
		file: File,
	) => Promise<unknown>;
	inspection?: ReturnType<typeof useJobInspection>;
	buildThumbnailUrl: (args: BuildThumbnailUrlArgs) => string;
	sourceNames?: ReadonlyMap<string, string>;
	isRefreshing: Accessor<boolean>;
	jobs: Accessor<JobDto[]>;
	onRefresh: () => void | Promise<void>;
	onRetry: (
		jobId: string,
		replacementUploadId?: string,
	) => void | Promise<void>;
	onBulkAction: (
		action: JobBulkAction,
		jobIds: string[],
	) => void | Promise<void>;
	onCancel: (jobId: string) => void | Promise<void>;
	onDownload: (job: JobDto) => void | Promise<void>;
	status: Accessor<JobListRequest["status"]>;
	onStatusChange: (status: JobListRequest["status"]) => void;
	type: Accessor<string | undefined>;
	onTypeChange: (type: string | undefined) => void;
	jobTypes: Accessor<QueryUiState<string[]>>;
	onRetryTypes: () => void;
	hasMore: Accessor<boolean>;
	isLoadingMore: Accessor<boolean>;
	loadMoreError: Accessor<boolean>;
	onLoadMore: () => void;
	state: Accessor<QueryUiState<JobListResponse>>;
};

export function JobsScreen(props: JobsScreenProps) {
	const activeFilter = () => props.status() ?? "all";
	const isUnfiltered = () => activeFilter() === "all" && !props.type();
	const resultsPanelId = `jobs-results-${createUniqueId()}`;
	const [scrollRoot, setScrollRoot] = createSignal<HTMLDivElement>();
	const [localSelection, setLocalSelection] = createSignal<string | null>(null);
	const selectedJobIds = new ReactiveSet<string>();
	const [bulkAction, setBulkAction] = createSignal<JobBulkAction | null>(null);
	const [isApplyingBulkAction, setIsApplyingBulkAction] = createSignal(false);

	// During hydration keep the inspector unmounted until the real viewport is known.
	const [narrow, setNarrow] = createSignal<boolean>();
	const [dismissed, setDismissed] = createSignal(false);
	const explicitId = () =>
		props.inspection ? props.inspection.id() : localSelection();
	// Keep the initial row stable across live insertions until its filter changes.
	const automatic = createMemo(
		(previous?: {
			status: JobListRequest["status"];
			type: string | undefined;
			job: JobDto;
		}) => {
			if (narrow() !== false || dismissed() || explicitId()) return;
			const status = props.status();
			const type = props.type();
			const rows = props.jobs();
			const current =
				previous && previous.status === status && previous.type === type
					? rows.find((row) => row.id === previous.job.id)
					: undefined;
			const job = current ?? rows[0];
			return job ? { status, type, job } : undefined;
		},
	);
	const selectedJob = createMemo(() => {
		const id = explicitId();
		if (id)
			return props.inspection
				? props.inspection.job()
				: props.jobs().find((job) => job.id === id);
		return automatic()?.job;
	});
	let restoreTop = untrack(() => props.initialScrollTop) ?? 0;
	createEffect(
		() => ({
			root: scrollRoot(),
			phase: props.state().phase,
			rows: props.jobs().length,
			more: props.hasMore(),
			busy: props.isRefreshing() || props.isLoadingMore(),
			failed: props.loadMoreError(),
		}),
		({ root, phase, rows, more, busy, failed }) => {
			if (!restoreTop || !root || phase !== "data" || !rows) return;
			root.scrollTop = restoreTop;
			if (root.scrollTop + 1 >= restoreTop || !more || failed) restoreTop = 0;
			else if (!busy) untrack(() => props.onLoadMore());
		},
	);
	onSettled(() => {
		const viewport = window.matchMedia("(width < 64rem)");
		const update = () => setNarrow(viewport.matches);
		update();
		viewport.addEventListener("change", update);
		return () => viewport.removeEventListener("change", update);
	});
	const closeInspector = () => {
		setDismissed(true);
		if (!explicitId()) return;
		if (props.inspection) props.inspection.clear();
		else setLocalSelection(null);
	};

	const selectJob = (job: JobDto) => {
		setDismissed(false);
		if (props.inspection) props.inspection.select(job.id);
		else setLocalSelection(job.id);
	};
	const selectedId = createMemo(() => selectedJob()?.id);
	createEffect(
		() => ({ id: selectedId(), root: scrollRoot() }),
		({ id, root }, previous) => {
			const previousId = previous?.id;
			if (id || !previousId) return;
			root
				?.querySelector<HTMLButtonElement>(
					`button[data-job-id="${CSS.escape(previousId)}"]`,
				)
				?.focus({ preventScroll: true });
		},
	);
	const eligibleIds = (action: JobBulkAction | null) => {
		const jobs = props.jobs();
		if (action === "retry") return getRetryableJobIds(jobs);
		return jobs.filter((job) => canSelectJob(job, action)).map((job) => job.id);
	};
	const selectableJobIds = createMemo(() => eligibleIds(bulkAction()));
	const changeBulkAction = (action: JobBulkAction | null) => {
		setBulkAction(action);
		const eligible = new Set(eligibleIds(action));
		for (const id of selectedJobIds)
			if (!eligible.has(id)) selectedJobIds.delete(id);
	};
	const selectedEligibleIds = createMemo(() =>
		selectableJobIds().filter((jobId) => selectedJobIds.has(jobId)),
	);
	const clearBulkSelection = () => {
		selectedJobIds.clear();
		setBulkAction(null);
	};
	const resetFilteredList = () => {
		restoreTop = 0;
		setDismissed(false);
		if (explicitId()) {
			if (props.inspection) props.inspection.clear();
			else setLocalSelection(null);
		}
		scrollRoot()?.scrollTo({ top: 0 });
		clearBulkSelection();
	};
	const changeStatus = (value: string) => {
		const filter = JOB_FILTERS.find((item) => item.value === value);
		if (!filter) return;
		props.onStatusChange(filter.value === "all" ? undefined : filter.value);
		resetFilteredList();
	};
	const toggleJob = (jobId: string) => {
		toggleJobSelection(selectedJobIds, jobId);
	};
	const toggleAllJobs = () => {
		toggleAllJobSelection(selectedJobIds, selectableJobIds());
	};
	const applyBulkAction = async () => {
		const action = bulkAction();
		const jobIds = selectedEligibleIds();
		if (!action || jobIds.length === 0 || isApplyingBulkAction()) {
			return;
		}
		setIsApplyingBulkAction(true);
		try {
			await props.onBulkAction(action, jobIds);
			clearBulkSelection();
		} catch {
			// The route reports mutation failures; keep any remaining selection visible.
		} finally {
			setIsApplyingBulkAction(false);
		}
	};
	const refresh = async () => {
		await props.onRefresh();
	};

	const Inspector = () => (
		<JobsInspector
			loadTargets={props.loadTargets}
			onUploadTarget={props.onUploadTarget}
			buildThumbnailUrl={props.buildThumbnailUrl}
			job={selectedJob()}
			onClose={closeInspector}
			onOpenMedia={(source, media) => {
				const id = selectedId();
				if (id)
					props.onOpenMedia(source, media, id, scrollRoot()?.scrollTop ?? 0);
			}}
			onCancel={props.onCancel}
			onDownload={props.onDownload}
			onRetry={props.onRetry}
			sourceNames={props.sourceNames}
		/>
	);
	return (
		<ManagementScreen
			header={
				<header class="shrink-0 border-border border-b bg-card px-3 py-3 sm:px-4 lg:px-6">
					<div class="flex items-start justify-between gap-3">
						<div class="min-w-0 flex-1">
							<h1 class="font-semibold text-foreground text-xl tracking-tight">
								{t("navigation.jobs")}
							</h1>
							<p class="mt-0.5 text-muted-foreground text-xs">
								{t("jobsScreen.reviewBackgroundJobProgressFailuresAndHistory")}
							</p>
						</div>
						<div class="flex shrink-0 items-center gap-2">
							<Show when={props.state().data}>
								{(data) => (
									<span class="hidden text-xs text-muted-foreground sm:inline">
										{t("jobsScreen.valueJobs", {
											value0: String(data().total.toLocaleString()),
										})}
									</span>
								)}
							</Show>
							<Button
								aria-busy={props.isRefreshing()}
								class="min-h-11 sm:min-h-8"
								disabled={props.isRefreshing()}
								onClick={() => void refresh()}
								size="sm"
								variant="outline"
							>
								<RefreshCw aria-hidden="true" size={14} />
								{props.isRefreshing()
									? t("jobsScreen.refreshing")
									: t("actions.refresh")}
							</Button>
						</div>
					</div>
				</header>
			}
		>
			<div class="grid min-h-0 min-w-0 flex-1 grid-cols-1 lg:grid-cols-workspace-sidebar">
				<ManagementScrollArea
					data-scroll-restoration-id="jobs-list"
					ref={setScrollRoot}
					class={`@container/jobs-pane ${MANAGEMENT_CONTENT_PADDING}`}
				>
					<Show when={props.processingClient}>
						{(client) => <MediaProcessingPanel client={client()} />}
					</Show>
					<Show when={props.inspection?.failed()}>
						<ErrorState
							title={t("jobsScreen.couldNotLoadTheSelectedJob")}
							description={t(
								"jobsScreen.reloadTheJobOrSelectAnotherOneFromThe",
							)}
							onRetry={() => props.inspection?.retry()}
						/>
					</Show>
					<Tabs
						class="grid w-full min-w-0 gap-6 @3xl/jobs-pane:grid-cols-settings-sidebar @5xl/jobs-pane:gap-8"
						onChange={changeStatus}
						orientation="vertical"
						value={activeFilter()}
					>
						<TabsList
							aria-label={t("jobsScreen.jobStatusFilter")}
							class="hidden h-auto justify-start gap-1 rounded-none bg-transparent p-0 @3xl/jobs-pane:sticky @3xl/jobs-pane:top-5 @3xl/jobs-pane:flex @3xl/jobs-pane:flex-col @3xl/jobs-pane:self-start @3xl/jobs-pane:border-r @3xl/jobs-pane:border-border @3xl/jobs-pane:pr-4"
						>
							<For each={JOB_FILTERS}>
								{(filter) => {
									const Icon = filter.icon;
									return (
										<TabsTrigger
											aria-controls={resultsPanelId}
											class="min-h-10 w-full justify-start gap-2.5 rounded-md px-2.5 text-muted-foreground shadow-none data-[selected]:bg-accent data-[selected]:text-primary"
											id={`${resultsPanelId}-tab-${filter.value}`}
											type="button"
											value={filter.value}
										>
											<CategoryLabel
												description={filter.description}
												icon={<Icon aria-hidden="true" size={16} />}
												label={filter.label}
											/>
										</TabsTrigger>
									);
								}}
							</For>
						</TabsList>
						<div
							aria-labelledby={`${resultsPanelId}-tab-${activeFilter()}`}
							class="@container/jobs-list mt-0 min-w-0"
							id={resultsPanelId}
							role="tabpanel"
						>
							<JobsFilterControls
								activeFilter={activeFilter()}
								hasJobTypesError={Boolean(props.jobTypes().error)}
								jobTypes={props.jobTypes().data ?? []}
								onRetryTypes={props.onRetryTypes}
								onStatusChange={changeStatus}
								onTypeChange={(type) => {
									props.onTypeChange(type);
									resetFilteredList();
								}}
								type={props.type()}
							/>
							<Switch>
								<Match when={props.state().phase === "pending"}>
									<JobsTableSkeleton />
								</Match>
								<Match when={props.state().phase === "error"}>
									<ErrorState
										description={t("jobsScreen.checkYourConnectionAndTryAgain")}
										onRetry={refresh}
										title={t("jobsScreen.couldNotLoadJobs")}
									/>
								</Match>
								<Match when={props.state().phase === "offline"}>
									<OfflineState
										description={t(
											"jobsScreen.tryAgainWhenYourConnectionReturns",
										)}
										onRetry={refresh}
									/>
								</Match>
								<Match
									when={
										props.state().phase === "data" ||
										props.state().phase === "empty"
									}
								>
									<Show
										fallback={
											<EmptyState
												description={t(
													isUnfiltered()
														? "jobsScreen.newJobsAndTheirStatusWillAppearHere"
														: "jobsScreen.adjustFiltersToSeeJobs",
												)}
												icon={<Clock3 size={20} />}
												title={t(
													isUnfiltered()
														? "jobsScreen.noJobsYet"
														: "jobsScreen.noMatchingJobs",
												)}
											/>
										}
										when={props.jobs().length > 0}
									>
										<JobsBulkActions
											action={bulkAction()}
											allSelected={
												selectableJobIds().length > 0 &&
												selectedEligibleIds().length ===
													selectableJobIds().length
											}
											hasSelection={selectedEligibleIds().length > 0}
											isApplying={isApplyingBulkAction()}
											onActionChange={changeBulkAction}
											onApply={applyBulkAction}
											onToggleAll={toggleAllJobs}
											selectableCount={selectableJobIds().length}
											selectedCount={selectedEligibleIds().length}
										/>
										<JobsTable
											bulkAction={bulkAction()}
											buildThumbnailUrl={props.buildThumbnailUrl}
											jobs={props.jobs()}
											onSelect={selectJob}
											onToggleSelect={toggleJob}
											selectedJobId={selectedId() ?? null}
											selectedJobIds={selectedJobIds}
											sourceNames={props.sourceNames}
										/>
									</Show>
									<Show when={props.jobs().length > 0}>
										<p
											class="mt-3 text-xs text-muted-foreground"
											aria-live="polite"
										>
											{t("jobsScreen.showingValueValueOfValueValueJobs", {
												value1: props.jobs().length.toLocaleString(),
												value3: (
													props.state().data?.total ?? 0
												).toLocaleString(),
											})}
										</p>
									</Show>
									<JobsLoadMore
										hasMore={props.hasMore}
										isLoadingMore={props.isLoadingMore}
										isRefreshing={props.isRefreshing}
										loadMoreError={props.loadMoreError}
										onLoadMore={props.onLoadMore}
										root={scrollRoot}
									/>
								</Match>
							</Switch>
						</div>
					</Tabs>
				</ManagementScrollArea>

				<Show when={narrow() && selectedId()} keyed>
					<Sheet
						open={true}
						onOpenChange={(open) => {
							if (!open) closeInspector();
						}}
					>
						<SheetContent
							side="right"
							class="workspace-theme w-11/12 bg-surface-subtle p-0"
							showCloseButton={false}
						>
							<SheetTitle class="sr-only">
								{t("jobsScreen.jobDetails")}
							</SheetTitle>
							<Inspector />
						</SheetContent>
					</Sheet>
				</Show>
				<div class="hidden min-h-0 min-w-0 bg-surface-subtle lg:block">
					<Show
						when={narrow() === false && selectedId()}
						keyed
						fallback={
							<div class="h-full border-l border-border p-4">
								<h2 class="mb-5 font-semibold text-base">
									{t("jobsScreen.jobDetails")}
								</h2>
								<Show
									when={
										narrow() === undefined ||
										props.state().phase === "pending" ||
										(explicitId() && !props.inspection?.failed())
									}
									fallback={
										<p class="text-sm text-muted-foreground">
											{t(
												props.state().phase === "empty"
													? "jobsScreen.noMatchingJobs"
													: "jobsScreen.selectAJobToSeeItsTargetAndStatus",
											)}
										</p>
									}
								>
									<LoadingRegion
										label={t("jobsScreen.loadingJobs")}
										class="space-y-4"
									>
										<Skeleton class="h-6 w-2/3" />
										<Skeleton class="h-2 w-full" />
										<Skeleton class="h-9 w-32" />
										<Skeleton class="h-48 w-full" />
									</LoadingRegion>
								</Show>
							</div>
						}
					>
						<Inspector />
					</Show>
				</div>
			</div>
		</ManagementScreen>
	);
}
