import X from "@lucide/solid/icons/x";
import ArrowUpRight from "@lucide/solid/icons/arrow-up-right";
import Ban from "@lucide/solid/icons/ban";
import ChevronDown from "@lucide/solid/icons/chevron-down";
import Download from "@lucide/solid/icons/download";
import RotateCcw from "@lucide/solid/icons/rotate-ccw";
import CircleAlert from "@lucide/solid/icons/triangle-exclamation-point";
import {
	canCancelJobType,
	canRetryJob,
	canResumeCancelledItems,
	hasBatchTargetHistory,
	legacyBatchTargetType,
	type JobDto,
} from "@solid-imager/core/jobs";
import { t } from "@solid-imager/i18n";
import { createSignal, Show } from "solid-js";
import { Alert, AlertDescription } from "../../primitives/alert";
import { Button } from "../../primitives/button";
import { Callout, CalloutContent } from "../../primitives/callout";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "../../primitives/collapsible";
import { jobTypeLabel } from "../../shared/display-labels";
import type { BuildThumbnailUrlArgs } from "../../media/thumbnail-source";
import { ManagementScrollArea } from "../../workspace/management-layout";
import { formatDate } from "../manager/utils";
import { BatchTargetList } from "./batch-target-list";
import { JobProgress, JobStatusBadge, JobThumbnail } from "./job-progress";
import { type LoadTargets, statusLabel } from "./jobs-filters";

export function JobsInspector(props: {
	loadTargets?: LoadTargets;
	onUploadTarget?: (
		sourceId: string,
		reservationId: string,
		filename: string,
		file: File,
	) => Promise<unknown>;
	buildThumbnailUrl: (args: BuildThumbnailUrlArgs) => string;
	onClose: () => void;
	onOpenMedia: (mediaSourceId: string, mediaId: string) => void;
	job: JobDto | undefined;
	onCancel: (jobId: string) => void | Promise<void>;
	onDownload: (job: JobDto) => void | Promise<void>;
	onRetry: (
		jobId: string,
		replacementUploadId?: string,
	) => void | Promise<void>;
	sourceNames?: ReadonlyMap<string, string>;
}) {
	const [isRetrying, setIsRetrying] = createSignal(false);
	const [isCancelling, setIsCancelling] = createSignal(false);
	const [isDownloading, setIsDownloading] = createSignal(false);

	const retry = async () => {
		const job = props.job;
		if (!job || !canRetryJob(job) || isRetrying()) return;
		setIsRetrying(true);
		try {
			await props.onRetry(job.id);
		} catch {
			// The route reports mutation failures; keep the selected job visible.
		} finally {
			setIsRetrying(false);
		}
	};
	const download = async () => {
		const job = props.job;
		if (!job?.artifact || isDownloading()) return;
		setIsDownloading(true);
		try {
			await props.onDownload(job);
		} catch {
			// The route reports download failures; keep the selected job visible.
		} finally {
			setIsDownloading(false);
		}
	};
	const cancel = async () => {
		const job = props.job;
		if (
			!job ||
			(job.status !== "pending" && job.status !== "in_progress") ||
			job.cancelRequestedAt ||
			!canCancelJobType(job.type, job.progress) ||
			isCancelling()
		)
			return;
		setIsCancelling(true);
		try {
			await props.onCancel(job.id);
		} catch {
			// The route reports mutation failures; keep the selected job visible.
		} finally {
			setIsCancelling(false);
		}
	};

	return (
		<aside
			aria-label={t("jobsScreen.jobDetails")}
			data-job-id={props.job?.id}
			data-job-status={props.job?.status}
			class="flex h-full min-h-0 min-w-0 flex-col bg-surface-subtle lg:border-l lg:border-border"
		>
			<Show when={props.job}>
				{(job) => (
					<>
						<header class="shrink-0 border-b border-border bg-surface-subtle p-4">
							<div class="flex items-center justify-between gap-2">
								<h2 class="text-base font-semibold">
									{t("jobsScreen.jobDetails")}
								</h2>
								<Button
									variant="ghost"
									size="icon"
									aria-label={t("jobsScreen.closeDetails")}
									onClick={props.onClose}
								>
									<X aria-hidden="true" size={18} />
								</Button>
							</div>
							<div class="mt-2 flex flex-wrap items-center justify-between gap-2">
								<h3 class="min-w-0 wrap-anywhere text-sm font-medium">
									{jobTypeLabel(job().type)}
								</h3>
								<JobStatusBadge status={job().status} />
							</div>
							<Show when={job().progress}>
								{(progress) => (
									<div class="mt-4">
										<p class="mb-2 text-xs text-muted-foreground">
											{t("jobsScreen.progress")}
										</p>
										<JobProgress progress={progress()} />

										<Show when={progress().cancelled}>
											<p class="mt-1 text-xs text-muted-foreground tabular-nums">
												{t("jobsScreen.cancelledCount", {
													count: String(progress().cancelled),
												})}
											</p>
										</Show>
									</div>
								)}
							</Show>

							<Show when={job().progress}>
								{(progress) => (
									<p class="mt-2 text-xs text-muted-foreground">
										{t("jobsScreen.batchSummary", {
											completed: String(progress().processed),
											failed: String(progress().failed),
											remaining: String(
												Math.max(
													0,
													progress().total -
														progress().processed -
														progress().failed -
														(progress().cancelled ?? 0),
												),
											),
										})}
									</p>
								)}
							</Show>
							<div class="mt-4 flex flex-wrap gap-2">
								<Show when={job().artifact}>
									{(artifact) => (
										<Button
											aria-busy={isDownloading()}
											variant="outline"
											class="h-auto max-w-full justify-start px-3 py-2 text-primary"
											disabled={isDownloading()}
											onClick={() => void download()}
											type="button"
										>
											<Download aria-hidden="true" size={15} />
											<span class="min-w-0 truncate">
												{isDownloading()
													? t("jobsScreen.downloading")
													: t("jobsScreen.downloadValue", {
															value0: String(artifact().fileName),
														})}
											</span>
										</Button>
									)}
								</Show>

								<div class="flex flex-wrap gap-2">
									<Show
										fallback={null}
										when={
											(job().status === "pending" ||
												job().status === "in_progress") &&
											canCancelJobType(job().type, job().progress)
										}
									>
										<Button
											aria-busy={isCancelling()}
											class="min-h-11 w-full sm:min-h-9 sm:w-auto"
											disabled={isCancelling() || !!job().cancelRequestedAt}
											data-job-action="cancel"
											onClick={() => void cancel()}
											variant="outline"
										>
											<Ban aria-hidden="true" size={15} />
											{isCancelling() || job().cancelRequestedAt
												? t("jobsScreen.cancelling")
												: job().type === "import_batch_parent"
													? t("jobsScreen.cancelImportBatch")
													: t("jobsScreen.cancelJob")}
										</Button>
									</Show>
									<Show when={canRetryJob(job())}>
										<Button
											aria-busy={isRetrying()}
											class="min-h-11 w-full sm:min-h-9 sm:w-auto"
											disabled={isRetrying()}
											data-job-action="retry"
											onClick={() => void retry()}
											variant="outline"
										>
											<RotateCcw aria-hidden="true" size={15} />
											{isRetrying()
												? t("status.retrying")
												: job().status === "cancelled" &&
													  canResumeCancelledItems(job().type, job().progress)
													? t("jobsScreen.resumeRemaining")
													: hasBatchTargetHistory(job().type, job().progress)
														? t("jobsScreen.retryFailedStages")
														: t("jobsScreen.retryJob")}
										</Button>
									</Show>
								</div>
							</div>
						</header>
						<ManagementScrollArea class="px-3 py-4">
							<Show when={job().error}>
								{(error) => (
									<Alert class="mt-3" variant="destructive">
										<CircleAlert aria-hidden="true" size={16} />
										<AlertDescription class="break-words">
											{error()}
										</AlertDescription>
									</Alert>
								)}
							</Show>

							<Show when={job().cancelRequestedAt}>
								<Callout class="mt-3" variant="warning">
									<CalloutContent class="mt-0 text-xs">
										{t("jobsScreen.cancellationRequestedAtValue", {
											value0: String(formatDate(job().cancelRequestedAt)),
										})}
									</CalloutContent>
								</Callout>
							</Show>

							<Show
								when={
									(hasBatchTargetHistory(job().type, job().progress) ||
										legacyBatchTargetType(
											job().type,
											job().status,
											job().progress,
										)) &&
									job().id
								}
								keyed
							>
								{(id) => (
									<Show when={props.loadTargets}>
										{(load) => (
											<BatchTargetList
												onOpenMedia={props.onOpenMedia}
												active={
													job().status === "pending" ||
													job().status === "in_progress"
												}
												buildThumbnailUrl={props.buildThumbnailUrl}
												id={id}
												load={load()}
												upload={
													props.onUploadTarget &&
													job().mediaSourceId &&
													(!job().cancelRequestedAt || canRetryJob(job()))
														? async (reservation, filename, file) => {
																const source = job().mediaSourceId;
																const upload = props.onUploadTarget;
																if (!source || !upload) return;
																if (canRetryJob(job()))
																	await props.onRetry(id, reservation);
																await upload(
																	source,
																	reservation,
																	filename,
																	file,
																);
															}
														: undefined
												}
											/>
										)}
									</Show>
								)}
							</Show>
							<Show when={job().targetMediaId && job().mediaSourceId}>
								<button
									type="button"
									class="group mt-2 block w-full cursor-pointer overflow-hidden rounded-md border border-border bg-card hover:border-primary focus-visible:outline-2 focus-visible:outline-ring"
									onClick={() => {
										const { mediaSourceId, targetMediaId } = job();
										if (mediaSourceId && targetMediaId)
											props.onOpenMedia(mediaSourceId, targetMediaId);
									}}
									aria-label={t("jobsScreen.openMedia")}
								>
									<JobThumbnail
										alt={t("jobsScreen.targetMediaForValueJob", {
											value0: String(jobTypeLabel(job().type)),
										})}
										buildUrl={props.buildThumbnailUrl}
										class="max-h-64 w-full object-contain"
										height={192}
										job={job()}
										requestedSize={512}
										width={256}
									/>
									<span class="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-sm font-medium text-primary group-hover:underline">
										{t("jobsScreen.openMedia")}
										<ArrowUpRight aria-hidden="true" size={16} />
									</span>
								</button>
							</Show>

							<Collapsible class="mt-6 border-t border-border pt-4">
								<CollapsibleTrigger class="group flex min-h-11 w-full items-center justify-between gap-2 rounded-md text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
									{t("jobsScreen.executionInfo")}
									<ChevronDown
										aria-hidden="true"
										size={16}
										class="group-data-[open]:rotate-180"
									/>
								</CollapsibleTrigger>
								<CollapsibleContent>
									<dl class="mt-3 grid gap-3 text-xs">
										<div class="flex justify-between gap-3">
											<dt class="text-muted-foreground">
												{t("jobsScreen.status")}
											</dt>
											<dd class="text-right text-foreground">
												{statusLabel(job().status)}
											</dd>
										</div>
										<div class="flex justify-between gap-3">
											<dt class="text-muted-foreground">
												{t("labels.source")}
											</dt>
											<dd
												class="min-w-0 break-all text-right text-foreground"
												title={job().mediaSourceId ?? undefined}
											>
												{(job().mediaSourceId
													? props.sourceNames?.get(job().mediaSourceId ?? "")
													: undefined) ??
													job().mediaSourceId ??
													"—"}
											</dd>
										</div>
										<div class="flex justify-between gap-3">
											<dt class="text-muted-foreground">
												{t("jobsScreen.created")}
											</dt>
											<dd class="text-right text-foreground tabular-nums">
												{formatDate(job().createdAt, { includeTime: true })}
											</dd>
										</div>
										<div class="flex justify-between gap-3">
											<dt class="text-muted-foreground">
												{t("jobsScreen.updated")}
											</dt>
											<dd class="text-right text-foreground tabular-nums">
												{formatDate(job().updatedAt, { includeTime: true })}
											</dd>
										</div>
										<div class="flex justify-between gap-3">
											<dt class="text-muted-foreground">
												{t("jobsScreen.attempts")}
											</dt>
											<dd class="text-right text-foreground tabular-nums">
												{job().attemptCount}
											</dd>
										</div>
										<div class="flex justify-between gap-3">
											<dt class="text-muted-foreground">
												{t("jobsScreen.started")}
											</dt>
											<dd class="text-right text-foreground tabular-nums">
												{job().startedAt ? formatDate(job().startedAt) : "—"}
											</dd>
										</div>
										<div class="flex justify-between gap-3">
											<dt class="text-muted-foreground">
												{t("jobsScreen.finished")}
											</dt>
											<dd class="text-right text-foreground tabular-nums">
												{job().finishedAt ? formatDate(job().finishedAt) : "—"}
											</dd>
										</div>
										<div class="flex justify-between gap-3">
											<dt class="text-muted-foreground">
												{t("jobsScreen.target")}
											</dt>
											<dd class="min-w-0 break-all text-right text-foreground">
												{job().targetMediaId ?? "—"}
											</dd>
										</div>
										<div class="flex justify-between gap-3">
											<dt class="text-muted-foreground">
												{t("jobsScreen.jobID")}
											</dt>
											<dd class="min-w-0 break-all text-right text-foreground">
												{job().id}
											</dd>
										</div>
									</dl>
								</CollapsibleContent>
							</Collapsible>
						</ManagementScrollArea>
					</>
				)}
			</Show>
		</aside>
	);
}
