import { debounce } from "@solid-primitives/scheduled";
import type { JobDto } from "@solid-imager/core/jobs";
import type { SimilarityModel } from "@solid-imager/core/search";
import { getErrorMessage } from "@solid-imager/core/utils";
import { t } from "@solid-imager/i18n";
import { isServer } from "@solidjs/web";
import { type QueryClient, useQuery } from "@tanstack/solid-query";
import {
	type Accessor,
	createSignal,
	onCleanup,
	onSettled,
	type Setter,
	untrack,
} from "solid-js";
import { jobsQueryKeys } from "../query-options/jobs-query";
import { readQueryData } from "../shared/query-state";
import { toast } from "../primitives/toast";
import { useObservedQuery } from "../utils/observe-query";
import type {
	ManagerJobHandlers,
	UseBatchJobEventsOptions,
} from "./batch-job-events.types";
import {
	forgetManagerBatchRun,
	managerSessionStorage,
	readManagerBatchRun,
	saveManagerBatchRun,
} from "./manager-batch-run";
import {
	createManagerBatchState,
	type ManagerBatchContext,
} from "./manager-batch-state";
import type {
	ManagerEntityType,
	ManagerPageMutationActions,
	StartBatchJobResult,
	StartBatchTaggingResult,
} from "./manager-page.types";

export function createManagerBatchController(options: {
	activeTab: Accessor<ManagerEntityType>;
	setActiveTab: Setter<ManagerEntityType>;
	actions: ManagerPageMutationActions;
	queryClient: QueryClient;
	initialActiveBatches?: Accessor<JobDto[] | undefined>;
	useBatchJobEvents?: (
		activeJobId: Accessor<string | null>,
		handlers: ManagerJobHandlers,
		options?: UseBatchJobEventsOptions,
	) => void;
	onBatchTaggingStart?: (result: StartBatchTaggingResult) => void;
	onOpenJobs?: (jobId?: string) => void;
}) {
	const {
		activeTab,
		setActiveTab,
		actions,
		queryClient,
		initialActiveBatches,
		useBatchJobEvents,
		onBatchTaggingStart,
		onOpenJobs,
	} = options;

	const [selectedSourceId, setSelectedSourceId] = createSignal<
		string | undefined
	>(undefined);
	function changeSelectedSourceId(): undefined;
	function changeSelectedSourceId<U extends string | undefined>(
		value: U | ((previous: string | undefined) => U),
	): U;
	function changeSelectedSourceId(
		value?: string | ((previous: string | undefined) => string | undefined),
	) {
		const next = setSelectedSourceId(value);
		batches.invalidateScans();
		return next;
	}

	const [forceRetag, setForceRetag] = createSignal(false);
	function changeForceRetag(
		value: boolean | ((previous: boolean) => boolean),
	): boolean {
		const next = setForceRetag(value);
		batches.invalidateScans();
		return next;
	}
	const [vectorModel, setVectorModel] = createSignal<SimilarityModel>(
		actions.startBatchEmbeddingExtraction ? "embeddinggemma2" : "ccip",
	);
	function changeVectorModel(
		value: SimilarityModel | ((previous: SimilarityModel) => SimilarityModel),
	): SimilarityModel {
		const next = setVectorModel(value);
		batches.invalidateScans();
		return next;
	}
	const batches = createManagerBatchState((run) => {
		const storage = managerSessionStorage();
		if (storage) saveManagerBatchRun(storage, run);
	});
	const activeJobId = batches.activeJobId;
	const trackedRun = batches.trackedRun;

	const batchDisplay = () => {
		const tab = activeTab();
		return tab === "tagging" || tab === "vectors" || tab === "thumbnails"
			? batches.display(tab)
			: null;
	};
	const batchPendingAction = () => {
		const tab = activeTab();
		return tab === "tagging" || tab === "vectors" || tab === "thumbnails"
			? batches.pending(tab)
			: null;
	};
	const jobStatus = () => batchDisplay()?.status ?? null;
	const jobProgress = () => {
		const display = batchDisplay();
		return display?.progress
			? { jobId: display.jobId ?? undefined, ...display.progress }
			: null;
	};
	const taggingStatus = () => batchDisplay()?.message ?? null;

	const activeBatchesKey = jobsQueryKeys.activeBatches();
	const hadActiveBatches =
		queryClient.getQueryData(activeBatchesKey) !== undefined ||
		untrack(() => initialActiveBatches?.()) !== undefined;
	const [eventsConnected, setEventsConnected] = createSignal(false);

	const activeBatches = useObservedQuery(() => ({
		queryKey: activeBatchesKey,
		initialData: initialActiveBatches?.(),
		queryFn: async () => {
			const versions = batches.readVersions();
			const jobs = await actions.getActiveBatches();
			for (const job of jobs) {
				const version = versions[job.id];
				if (version !== undefined) batches.acceptSnapshot(job, version);
			}
			return jobs;
		},
		// A cached snapshot is only trusted while the event stream feeds it. Until
		// the stream is connected (and again after it drops) poll the server so a
		// batch that finished while the page was closed cannot stay stale.
		enabled:
			!isServer &&
			(!useBatchJobEvents || !eventsConnected() || !hadActiveBatches),
		refetchInterval:
			useBatchJobEvents && !isServer && !eventsConnected() ? 30_000 : false,
		staleTime: 30_000,
	}));

	let connected = false;
	let refreshTimer: ReturnType<typeof setTimeout> | undefined;
	let disposed = false;
	let reading = false;
	let dirty = false;

	/** Coalesces job events into snapshot reads and schedules another read if an event arrives during a refresh. */
	function refreshActiveBatches() {
		dirty = true;
		if (reading || refreshTimer || disposed) return;
		refreshTimer = setTimeout(async () => {
			refreshTimer = undefined;
			reading = true;
			dirty = false;
			await activeBatches().refetch();
			reading = false;
			if (dirty) refreshActiveBatches();
		}, 250);
	}
	onCleanup(() => {
		disposed = true;
		clearTimeout(refreshTimer);
	});

	const scheduleTrackedRefresh = debounce(() => {
		if (!disposed) void trackedJob.refetch();
	}, 250);
	const trackedJob = useQuery<JobDto>(() => {
		const jobId = trackedRun()?.jobId;
		return {
			queryKey: jobsQueryKeys.detail(jobId ?? ""),
			queryFn: async () => {
				if (!jobId) throw new Error(t("useManagerPage.noTrackedBatch"));
				const version = batches.version(jobId);
				let job: JobDto;
				try {
					job = await actions.getJob(jobId);
				} catch (error) {
					const missing =
						typeof error === "object" &&
						error !== null &&
						"code" in error &&
						error.code === "NOT_FOUND";
					batches.failRead(
						jobId,
						missing
							? t("managerBatchState.theTrackedBatchNoLongerExists")
							: t("manager.progressError", { error: getErrorMessage(error) }),
					);
					if (missing && batches.forget(jobId)) {
						const storage = managerSessionStorage();
						if (storage) forgetManagerBatchRun(storage);
					}
					throw error;
				}
				if (
					!batches.acceptSnapshot(job, version) &&
					batches.version(jobId) !== version &&
					!disposed &&
					trackedRun()?.jobId === jobId
				) {
					scheduleTrackedRefresh();
				}
				return job;
			},
			enabled: !isServer && trackedRun() !== null,
			staleTime: 0,
		};
	});

	onSettled(() => {
		const storage = managerSessionStorage();
		const run = storage ? readManagerBatchRun(storage) : null;
		if (!run) return;
		setActiveTab(run.tab);
		setSelectedSourceId(run.mediaSourceId);
		setVectorModel(run.vectorModel);
		setForceRetag(run.force);
		batches.restore(run);
	});

	function batchContext(tab: ManagerBatchContext["tab"]): ManagerBatchContext {
		return {
			tab,
			vectorModel: vectorModel(),
			mediaSourceId: selectedSourceId(),
			force: tab === "thumbnails" ? false : forceRetag(),
		};
	}

	const handleScan = async () => {
		const tab = activeTab();
		if (tab !== "tagging" && tab !== "vectors") return;
		const request = batches.begin("scan", batchContext(tab));
		if (!request) return;
		const context = request.context;
		try {
			const scan =
				tab === "tagging"
					? actions.scanBatchTaggingTargets
					: context.vectorModel === "embeddinggemma2" &&
						  actions.scanBatchEmbeddingTargets
						? actions.scanBatchEmbeddingTargets
						: actions.scanBatchCcipTargets;
			const result = await scan({
				force: context.force,
				mediaSourceId: context.mediaSourceId,
			});
			batches.setRequestMessage(
				request,
				t("manager.scanResult", { count: result.count }),
			);
		} catch (error) {
			batches.setRequestMessage(
				request,
				t("manager.scanError", { error: getErrorMessage(error) }),
			);
			toast.error(
				t("useManagerPage.errorValue", {
					value0: String(getErrorMessage(error)),
				}),
			);
		} finally {
			batches.finish(request);
		}
	};

	async function startBatch(
		context: ManagerBatchContext,
		start: () => Promise<StartBatchJobResult>,
	) {
		const request = batches.begin("start", context);
		if (!request) return;
		try {
			const result = await start();
			if (result.success && result.jobId) {
				batches.acceptStart(request, result.jobId);
				if (context.tab === "tagging") onBatchTaggingStart?.(result);
				toast.success(result.message, {
					duration: 7000,
					action: onOpenJobs
						? {
								label: t("actions.viewJobs"),
								onClick: () => onOpenJobs(result.jobId),
							}
						: undefined,
				});
			} else {
				const message =
					result.message || t("useManagerPage.failedToStartBatchOperation");
				batches.setRequestMessage(request, message);
				if (result.success) toast.success(message);
				else toast.error(message);
			}
		} catch (error) {
			const message = t("useManagerPage.errorValue", {
				value0: String(getErrorMessage(error)),
			});
			batches.setRequestMessage(request, message);
			toast.error(message);
		} finally {
			batches.finish(request);
		}
	}

	const handleStartBatchCcipExtraction = () => {
		const context = batchContext("vectors");
		return startBatch(context, () =>
			(context.vectorModel === "embeddinggemma2" &&
				actions.startBatchEmbeddingExtraction
				? actions.startBatchEmbeddingExtraction
				: actions.startBatchCcipExtraction)({
				force: context.force,
				mediaSourceId: context.mediaSourceId,
			}),
		);
	};

	const handleStartBatchTagging = () => {
		const context = batchContext("tagging");
		return startBatch(context, () =>
			actions.startBatchTagging({
				force: context.force,
				mediaSourceId: context.mediaSourceId,
			}),
		);
	};

	const handleStartThumbnailWarmup = async () => {
		const context = batchContext("thumbnails");
		const mediaSourceId = context.mediaSourceId;
		if (!mediaSourceId) {
			toast.error(t("useManagerPage.selectAMediaSourceFirst"));
			return;
		}
		await startBatch(context, () =>
			actions.startThumbnailWarmup({
				mediaSourceId,
				missingOnly: true,
				size: 256,
			}),
		);
	};

	const refreshTrackedJob = () => {
		if (trackedRun()) void trackedJob.refetch();
	};

	const jobHandlers: ManagerJobHandlers = {
		handleJobProgress: (event) => {
			batches.observe({ event: "job-progress", data: event });
			refreshTrackedJob();
		},
		handleJobCompleted: (event) => {
			batches.observe({ event: "job-completed", data: event });
			toast.success(
				event.message || t("useManagerPage.batchOperationCompleted"),
			);
			refreshTrackedJob();
		},
		handleJobFailed: (event) => {
			batches.observe({ event: "job-failed", data: event });
			toast.error(
				t("useManagerPage.jobFailedValue", {
					value0: String(event.error || t("useManagerPage.unknownError")),
				}),
			);
			refreshTrackedJob();
		},
		handleJobCancelled: () => {
			const jobId = trackedRun()?.jobId;
			if (jobId) batches.observe({ event: "job-cancelled", data: { jobId } });
			refreshTrackedJob();
		},
	};

	useBatchJobEvents?.(activeJobId, jobHandlers, {
		subscribeImmediately: true,
		onEvent: (event) => {
			if (
				event.data.jobId !== activeJobId() ||
				event.event === "job-retried" ||
				event.event === "job-cancellation-requested"
			) {
				batches.observe(event);
			}
			if (
				event.event === "job-progress" ||
				event.event === "job-retried" ||
				activeBatches().isFetching ||
				readQueryData(activeBatches())?.some(
					(job) => job.id === event.data.jobId,
				)
			) {
				refreshActiveBatches();
			}
		},
		onConnected: () => {
			if (connected || hadActiveBatches || activeBatches().isError) {
				refreshActiveBatches();
			}
			connected = true;
			setEventsConnected(true);
			if (trackedRun()) void trackedJob.refetch();
		},
		onDisconnected: () => {
			setEventsConnected(false);
			refreshActiveBatches();
		},
	});

	return {
		vectorModel,
		setVectorModel: changeVectorModel as Setter<SimilarityModel>,
		selectedSourceId,
		setSelectedSourceId: changeSelectedSourceId,
		forceRetag,
		setForceRetag: changeForceRetag as Setter<boolean>,
		activeBatches: () => readQueryData(activeBatches()) ?? [],
		activeBatchesFailed: () => activeBatches().isError,
		retryActiveBatches: refreshActiveBatches,
		taggingStatus,
		jobProgress,
		jobStatus,
		activeJobId,
		batchPendingAction,
		batchDisplayKind: () => batchDisplay()?.kind ?? null,
		displayedJobId: () => batchDisplay()?.jobId ?? null,
		trackBatchJob: (job: JobDto) => {
			if (job.type === "region_detection_parent") {
				onOpenJobs?.(job.id);
				return;
			}
			const context = batchContext(
				job.type === "bulk_tagging_parent"
					? "tagging"
					: job.type === "thumbnail_generation_parent"
						? "thumbnails"
						: "vectors",
			);
			const run = {
				...context,
				jobId: job.id,
				mediaSourceId: job.mediaSourceId ?? undefined,
				vectorModel:
					job.type === "extract_embedding_batch" ||
					job.type === "batch_embedding_parent"
						? ("embeddinggemma2" as const)
						: ("ccip" as const),
			};
			batches.select(run);
			batches.acceptSnapshot(job, batches.version(job.id));
			setActiveTab(run.tab);
		},
		handleScan,
		handleStartBatchTagging,
		handleStartBatchCcipExtraction,
		handleStartThumbnailWarmup,
		jobHandlers,
	};
}
