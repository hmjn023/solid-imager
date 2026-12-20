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
import { Button } from "../primitives/button";
import type { useJobInspection } from "../hooks/use-job-inspection";
import type { QueryUiState } from "../shared/query-state";
import { Tabs, TabsList, TabsTrigger } from "../primitives/tabs";
import type { BuildThumbnailUrlArgs } from "../media/thumbnail-source";
import {
	CategoryLabel,
	MANAGEMENT_CATEGORY_GRID,
	MANAGEMENT_CATEGORY_LIST,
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
	getRetryableJobIds,
	toggleAllJobSelection,
	toggleJobSelection,
} from "./jobs-selection";

import {
	MediaProcessingPanel,
	type ProcessingClient,
} from "./jobs/media-processing";
export type JobsScreenProps = {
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
	onRetryMany: (jobIds: string[]) => void | Promise<void>;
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
	const [selectedJobIds, setSelectedJobIds] = createSignal<Set<string>>(
		new Set(),
	);
	const [bulkAction, setBulkAction] = createSignal<JobBulkAction | null>(null);
	const [isApplyingBulkAction, setIsApplyingBulkAction] = createSignal(false);

	const selectedJob = createMemo(() =>
		props.inspection
			? props.inspection.job()
			: props.jobs().find((job) => job.id === localSelection()),
	);
	const [detailOpen, setDetailOpen] = createSignal(false);

	const selectJob = (job: JobDto) => {
		setDetailOpen(true);
		if (props.inspection) props.inspection.select(job.id);
		else setLocalSelection(job.id);
	};
	const selectedId = createMemo(() => selectedJob()?.id);
	createEffect(selectedId, (id) => {
		if (id) setDetailOpen(true);
	});
	const retryableJobIds = createMemo(() => getRetryableJobIds(props.jobs()));
	const selectedRetryableJobIds = createMemo(() =>
		retryableJobIds().filter((jobId) => selectedJobIds().has(jobId)),
	);
	const clearBulkSelection = () => {
		setSelectedJobIds(new Set<string>());
		setBulkAction(null);
	};
	const changeStatus = (value: string) => {
		const filter = JOB_FILTERS.find((item) => item.value === value);
		if (!filter) return;
		props.onStatusChange(filter.value === "all" ? undefined : filter.value);
		scrollRoot()?.scrollTo({ top: 0 });
		clearBulkSelection();
	};
	const toggleJob = (jobId: string) => {
		setSelectedJobIds((current) => toggleJobSelection(current, jobId));
	};
	const toggleAllJobs = () => {
		setSelectedJobIds((current) =>
			toggleAllJobSelection(current, retryableJobIds()),
		);
	};
	const applyBulkAction = async () => {
		const action = bulkAction();
		const jobIds = selectedRetryableJobIds();
		if (action !== "retry" || jobIds.length === 0 || isApplyingBulkAction()) {
			return;
		}
		setIsApplyingBulkAction(true);
		try {
			await props.onRetryMany(jobIds);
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
			<div
				class={
					detailOpen() && selectedJob()
						? "grid min-h-0 min-w-0 flex-1 lg:grid-cols-jobs-inspector"
						: "grid min-h-0 min-w-0 flex-1"
				}
			>
				<ManagementScrollArea
					ref={setScrollRoot}
					class={
						detailOpen() && selectedJob()
							? "hidden px-3 py-4 sm:px-4 lg:block"
							: MANAGEMENT_CONTENT_PADDING
					}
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
						class={detailOpen() ? "grid gap-4" : MANAGEMENT_CATEGORY_GRID}
						onChange={changeStatus}
						orientation="vertical"
						value={activeFilter()}
					>
						<TabsList
							aria-label={t("jobsScreen.jobStatusFilter")}
							class={`hidden h-auto justify-start gap-1 rounded-none bg-transparent p-0 ${detailOpen() ? "" : `${MANAGEMENT_CATEGORY_LIST} lg:flex lg:flex-col lg:border-r lg:border-border lg:pr-4`}`}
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
								detailOpen={detailOpen()}
								hasJobTypesError={Boolean(props.jobTypes().error)}
								jobTypes={props.jobTypes().data ?? []}
								onRetryTypes={props.onRetryTypes}
								onStatusChange={changeStatus}
								onTypeChange={(type) => {
									props.onTypeChange(type);
									clearBulkSelection();
									scrollRoot()?.scrollTo({ top: 0 });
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
										<Show when={!detailOpen() && retryableJobIds().length > 0}>
											<JobsBulkActions
												action={bulkAction()}
												allSelected={
													selectedRetryableJobIds().length ===
													retryableJobIds().length
												}
												hasSelection={selectedRetryableJobIds().length > 0}
												isApplying={isApplyingBulkAction()}
												onActionChange={setBulkAction}
												onApply={applyBulkAction}
												onToggleAll={toggleAllJobs}
												selectableCount={retryableJobIds().length}
												selectedCount={selectedRetryableJobIds().length}
											/>
										</Show>
										<JobsTable
											compact={detailOpen()}
											buildThumbnailUrl={props.buildThumbnailUrl}
											jobs={props.jobs()}
											onSelect={selectJob}
											onToggleSelect={toggleJob}
											selectedJobId={selectedId() ?? null}
											selectedJobIds={selectedJobIds()}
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

				<Show when={detailOpen() && selectedJob()}>
					<JobsInspector
						loadTargets={props.loadTargets}
						onUploadTarget={props.onUploadTarget}
						buildThumbnailUrl={props.buildThumbnailUrl}
						job={selectedJob()}
						onBack={() => {
							const id = selectedId();
							setDetailOpen(false);
							if (props.inspection) props.inspection.clear?.();
							else setLocalSelection(null);
							if (!id) return;
							queueMicrotask(() =>
								scrollRoot()
									?.querySelector<HTMLButtonElement>(
										`button[data-job-id="${CSS.escape(id)}"]`,
									)
									?.focus({ preventScroll: true }),
							);
						}}
						onCancel={props.onCancel}
						onDownload={props.onDownload}
						onRetry={props.onRetry}
						sourceNames={props.sourceNames}
					/>
				</Show>
			</div>
		</ManagementScreen>
	);
}
