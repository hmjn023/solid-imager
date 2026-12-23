import type { BatchTargets, JobDto } from "@solid-imager/core/jobs";
import { t } from "@solid-imager/i18n";
import { createMemo, createUniqueId, For, Show } from "solid-js";
import { jobTypeLabel } from "../../shared/display-labels";
import { Progress } from "../../primitives/progress";
import { StatusBadge } from "../../primitives/status-badge";
import { ThumbnailImage } from "../../media/thumbnail-image";
import {
	type BuildThumbnailUrlArgs,
	createHttpThumbnailSource,
	type ThumbnailRequestSize,
} from "../../media/thumbnail-source";
import { statusLabel } from "./jobs-filters";

export function JobStatusBadge(props: { status: JobDto["status"] }) {
	return (
		<StatusBadge status={props.status}>{statusLabel(props.status)}</StatusBadge>
	);
}

export function JobProgress(props: {
	progress: JobDto["progress"];
	label?: string;
	barOnly?: boolean;
}) {
	const finished = () =>
		props.progress
			? props.progress.processed +
				props.progress.failed +
				(props.progress.cancelled ?? 0)
			: 0;
	const percent = () => {
		const progress = props.progress;
		if (!progress || progress.total === 0) return 0;
		const completionRatio = progress.importWork?.completionRatio;
		return completionRatio === undefined
			? Math.min(100, Math.round((finished() / progress.total) * 100))
			: Math.min(99, completionRatio * 100);
	};

	return (
		<Show
			fallback={<span class="text-muted-foreground">—</span>}
			when={props.progress}
		>
			{(progress) => (
				<div class="min-w-20 space-y-1">
					<Show when={!props.barOnly}>
						<div class="flex items-center justify-between gap-2 whitespace-nowrap text-xs tabular-nums">
							<span>{Math.round(percent())}%</span>
							<span class="text-muted-foreground">
								{finished().toLocaleString()}/
								{progress().total.toLocaleString()}
							</span>
						</div>
					</Show>
					<Progress
						aria-label={
							props.label ??
							t("jobsScreen.valueComplete", {
								value0: String(Math.round(percent())),
							})
						}
						class="h-1.5 bg-border [&>div]:bg-border [&>div>div]:rounded-full"
						maxValue={100}
						minValue={0}
						value={percent()}
					/>
				</div>
			)}
		</Show>
	);
}

export function ImportStageProgress(props: {
	stages: NonNullable<BatchTargets["stages"]>;
	active: boolean;
}) {
	const heading = createUniqueId();
	return (
		<section
			aria-labelledby={heading}
			class="mb-5 rounded-md border border-border bg-card p-3"
		>
			<h3 id={heading} class="font-semibold text-sm">
				{t("jobsScreen.stageProgress")}
			</h3>
			<Show when={props.active}>
				<p class="mt-1 text-xs text-muted-foreground">
					{t("jobsScreen.stageProgressScope")}
				</p>
			</Show>
			<ul class="mt-3 grid gap-x-5 gap-y-4 @lg:grid-cols-2">
				<For each={props.stages}>
					{(stage) => (
						<li class="min-w-0 space-y-1">
							<p class="font-medium text-sm">{jobTypeLabel(stage.type)}</p>
							<JobProgress progress={stage} label={jobTypeLabel(stage.type)} />
							<p class="text-xs text-muted-foreground tabular-nums">
								{t("jobsScreen.stageProgressCounts", {
									completed: stage.processed.toLocaleString(),
									running: stage.running.toLocaleString(),
									pending: stage.pending.toLocaleString(),
									failed: stage.failed.toLocaleString(),
								})}
							</p>
							<Show when={stage.cancelled > 0}>
								<p class="text-xs text-muted-foreground tabular-nums">
									{t("jobsScreen.cancelledCount", {
										count: stage.cancelled.toLocaleString(),
									})}
								</p>
							</Show>
						</li>
					)}
				</For>
			</ul>
		</section>
	);
}

export function JobThumbnail(props: {
	alt: string;
	buildUrl: (args: BuildThumbnailUrlArgs) => string;
	class: string;
	height: number;
	job: JobDto;
	requestedSize?: ThumbnailRequestSize;
	width: number;
}) {
	// Progress events replace the job row without changing the thumbnail.
	const mediaId = createMemo(() => props.job.targetMediaId);
	const sourceId = createMemo(() => props.job.mediaSourceId);
	const modified = createMemo(() => props.job.targetMediaModifiedAt?.getTime());
	const source = createMemo(() => {
		const targetMediaId = mediaId();
		const mediaSourceId = sourceId();
		const targetMediaModifiedAt = modified();
		if (
			!targetMediaId ||
			!mediaSourceId ||
			targetMediaModifiedAt === undefined
		) {
			return undefined;
		}

		return createHttpThumbnailSource({
			buildUrl: props.buildUrl,
			defaultSize: props.requestedSize ?? 256,
			mediaId: targetMediaId,
			mediaSourceId,
			modifiedAt: new Date(targetMediaModifiedAt),
		});
	});

	return (
		<Show
			fallback={
				<span aria-hidden="true" class="text-muted-foreground">
					—
				</span>
			}
			when={source()}
		>
			{(resolvedSource) => (
				<ThumbnailImage
					alt={props.alt}
					class={props.class}
					height={props.height}
					loading="lazy"
					source={resolvedSource()}
					width={props.width}
				/>
			)}
		</Show>
	);
}
