import {
	ChevronRight,
	Database,
	FileText,
	Layers,
} from "../../workspace/icons";
import type { JobDto } from "@solid-imager/core/jobs";
import { t } from "@solid-imager/i18n";
import { createProjection, For, Repeat, Show, snapshot } from "solid-js";
import { Button } from "../../primitives/button";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../../primitives/checkbox";
import { jobTypeLabel } from "../../shared/display-labels";
import { LoadingRegion, Skeleton } from "../../primitives/skeleton";
import {
	Table,
	TableBody,
	TableCaption,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "../../primitives/table";
import type { BuildThumbnailUrlArgs } from "../../media/thumbnail-source";
import { formatDate } from "../manager/utils";
import { JobProgress, JobStatusBadge, JobThumbnail } from "./job-progress";

function JobTargetSummary(props: {
	job: JobDto;
	sourceName?: string;
	buildThumbnailUrl: (args: BuildThumbnailUrlArgs) => string;
}) {
	const hasThumbnail = () =>
		Boolean(
			props.job.targetMediaId &&
				props.job.mediaSourceId &&
				props.job.targetMediaModifiedAt,
		);
	const countSummary = () => {
		const total = props.job.progress?.total;
		if (!total || total <= 0) return undefined;
		return t("jobsScreen.targetCountSummary", {
			count: total.toLocaleString(),
		});
	};
	const secondarySource = () => props.sourceName;
	const tooltip = () => {
		const parts: string[] = [];
		if (secondarySource()) parts.push(secondarySource() ?? "");
		if (countSummary()) parts.push(countSummary() ?? "");
		if (props.job.artifact?.fileName) parts.push(props.job.artifact.fileName);
		return parts.length > 0 ? parts.join(" · ") : undefined;
	};

	return (
		<Show
			fallback={
				<Show
					fallback={
						<Show
							fallback={
								<Show
									fallback={
										<span aria-hidden="true" class="text-muted-foreground">
											—
										</span>
									}
									when={secondarySource()}
								>
									{(name) => (
										<div
											class="flex max-w-full flex-col items-center justify-center gap-0.5 rounded-sm bg-muted/60 px-1.5 py-1 text-center text-muted-foreground"
											title={name()}
										>
											<Database aria-hidden="true" class="shrink-0" size={14} />
											<span class="max-w-full truncate text-label-xs leading-tight">
												{name()}
											</span>
										</div>
									)}
								</Show>
							}
							when={props.job.artifact?.fileName}
						>
							{(fileName) => (
								<div
									class="flex max-w-full flex-col items-center justify-center gap-0.5 rounded-sm bg-muted/60 px-1.5 py-1 text-center text-muted-foreground"
									title={tooltip() ?? fileName()}
								>
									<FileText aria-hidden="true" class="shrink-0" size={14} />
									<span class="max-w-full truncate text-label-xs leading-tight">
										{secondarySource() ?? fileName()}
									</span>
								</div>
							)}
						</Show>
					}
					when={countSummary()}
				>
					{(summary) => (
						<div
							class="flex max-w-full flex-col items-center justify-center gap-0.5 rounded-sm bg-muted/60 px-1.5 py-1 text-center text-foreground"
							title={tooltip()}
						>
							<Layers
								aria-hidden="true"
								class="shrink-0 text-muted-foreground"
								size={13}
							/>
							<span class="max-w-full truncate font-medium text-label-xs leading-tight tabular-nums">
								{summary()}
							</span>
							<Show when={secondarySource()}>
								{(name) => (
									<span class="hidden max-w-full truncate text-label-xs leading-tight text-muted-foreground @2xl/jobs-list:block">
										{name()}
									</span>
								)}
							</Show>
						</div>
					)}
				</Show>
			}
			when={hasThumbnail()}
		>
			<div class="flex size-11 items-center justify-center overflow-hidden rounded-sm text-xs">
				<JobThumbnail
					alt={t("jobsScreen.targetMediaForValueJob", {
						value0: String(jobTypeLabel(props.job.type)),
					})}
					buildUrl={props.buildThumbnailUrl}
					class="size-11 shrink-0 rounded-sm object-cover"
					height={44}
					job={props.job}
					width={44}
				/>
			</div>
		</Show>
	);
}

export function JobsTableSkeleton() {
	return (
		<LoadingRegion label={t("jobsScreen.loadingJobs")}>
			<div class="overflow-hidden rounded-md border border-border bg-card">
				<div class="h-10 border-border border-b bg-muted" />
				<div class="divide-y divide-border">
					<Repeat count={6}>
						{() => (
							<div class="flex items-center gap-4 px-4 py-3">
								<Skeleton class="size-10 shrink-0 rounded-sm" />
								<div class="min-w-0 flex-1 space-y-2">
									<Skeleton class="h-4 w-44 max-w-full" />
									<Skeleton class="h-3 w-20" />
								</div>
								<Skeleton class="h-6 w-20 shrink-0 rounded-full" />
								<Skeleton class="hidden h-4 w-28 shrink-0 sm:block" />
								<Skeleton class="hidden h-4 w-32 shrink-0 md:block" />
							</div>
						)}
					</Repeat>
				</div>
			</div>
		</LoadingRegion>
	);
}

function shouldIgnoreRowClick(target: EventTarget | null): boolean {
	if (!(target instanceof Element)) return false;
	return Boolean(
		target.closest('[role="checkbox"], input, button, a, label'),
	);
}

export function JobsTable(props: {
	compact: boolean;
	jobs: JobDto[];
	onSelect: (job: JobDto) => void;
	onToggleSelect: (jobId: string) => void;
	buildThumbnailUrl: (args: BuildThumbnailUrlArgs) => string;
	selectedJobId: string | null;
	selectedJobIds: ReadonlySet<string>;
	sourceNames?: ReadonlyMap<string, string>;
}) {
	const rows = createProjection(() => ({ jobs: snapshot(props.jobs) }), {
		jobs: [] as JobDto[],
	});
	return (
		<div class="overflow-hidden rounded-md border border-border bg-card">
			{/* Live progress must not resize columns and rewrap neighboring rows. */}
			<Table class="w-full table-fixed text-left">
				<TableCaption class="sr-only">
					{t("jobsScreen.jobListValueJobs", {
						value0: String(props.jobs.length),
					})}
				</TableCaption>
				<TableHeader class="border-border border-b bg-muted text-xs text-muted-foreground">
					<TableRow class="hover:bg-transparent">
						<TableHead
							class={
								props.compact
									? "hidden"
									: "h-auto w-10 px-2 py-2.5 text-center"
							}
							scope="col"
						>
							<span class="sr-only">{t("jobsScreen.select")}</span>
						</TableHead>
						<TableHead
							class={
								props.compact
									? "hidden"
									: "hidden h-auto w-16 px-2 py-2.5 @sm/jobs-list:table-cell @2xl/jobs-list:w-20"
							}
							scope="col"
						>
							{t("jobsScreen.target")}
						</TableHead>
						<TableHead class="h-auto px-3 py-2.5" scope="col">
							{t("jobsScreen.type")}
						</TableHead>
						<TableHead
							class={
								props.compact
									? "h-auto w-24 px-2 py-2.5"
									: "h-auto w-24 px-2 py-2.5 @lg/jobs-list:w-28 @lg/jobs-list:px-3"
							}
							scope="col"
						>
							{t("jobsScreen.status")}
						</TableHead>
						<TableHead
							class={
								props.compact
									? "hidden"
									: "hidden h-auto w-28 px-2 py-2.5 @2xl/jobs-list:table-cell @3xl/jobs-list:w-36 @3xl/jobs-list:px-3"
							}
							scope="col"
						>
							{t("jobsScreen.progress")}
						</TableHead>
						<TableHead
							class={
								props.compact
									? "hidden"
									: "hidden h-auto w-36 px-2 py-2.5 @lg/jobs-list:table-cell @2xl/jobs-list:w-40 @2xl/jobs-list:px-3"
							}
							scope="col"
						>
							{t("jobsScreen.updated")}
						</TableHead>
						<TableHead class="h-auto w-8 px-1 py-2.5" scope="col">
							<span class="sr-only">{t("jobsScreen.openJobDetails")}</span>
						</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					<For each={rows.jobs}>
						{(job) => {
							const isSelected = () => props.selectedJobId === job.id;
							const sourceName = () =>
								job.mediaSourceId
									? props.sourceNames?.get(job.mediaSourceId)
									: undefined;
							return (
								<TableRow
									class={`group/row cursor-pointer transition-colors ${
										isSelected()
											? "bg-accent hover:bg-accent"
											: "hover:bg-muted/70"
									}`}
									data-selected={isSelected()}
									onClick={(event) => {
										if (shouldIgnoreRowClick(event.target)) return;
										props.onSelect(job);
									}}
								>
									<TableCell
										class={
											props.compact
												? "hidden"
												: "px-2 py-2 text-center [&:has([role=checkbox])]:pr-2"
										}
									>
										<Show
											fallback={
												<span
													aria-hidden="true"
													class="block text-center text-muted-foreground"
												>
													—
												</span>
											}
											when={job.status === "failed"}
										>
											<Checkbox
												aria-label={t("jobsScreen.selectValueJob", {
													value0: String(jobTypeLabel(job.type)),
												})}
												checked={props.selectedJobIds.has(job.id)}
												class="flex min-h-11 items-center justify-center sm:min-h-9"
												onChange={() => props.onToggleSelect(job.id)}
											>
												<CheckboxControl class="border-input bg-card data-[checked]:border-primary data-[checked]:bg-primary" />
												<CheckboxLabel class="sr-only">
													{t("jobsScreen.selectValueJob", {
														value0: String(jobTypeLabel(job.type)),
													})}
												</CheckboxLabel>
											</Checkbox>
										</Show>
									</TableCell>
									<TableCell
										class={
											props.compact
												? "hidden"
												: "hidden px-2 py-2 @sm/jobs-list:table-cell"
										}
									>
										<div class="flex min-h-11 items-center justify-center">
											<JobTargetSummary
												buildThumbnailUrl={props.buildThumbnailUrl}
												job={job}
												sourceName={sourceName()}
											/>
										</div>
									</TableCell>
									<TableCell class="px-1 py-1.5 sm:px-2">
										<Button
											aria-label={t("jobsScreen.valueJobValue", {
												value0: String(jobTypeLabel(job.type)),
												value1: String(job.id),
											})}
											aria-pressed={isSelected()}
											variant="ghost"
											class="h-auto min-h-11 w-full flex-col items-start gap-0.5 whitespace-normal px-2 py-2 text-left hover:bg-transparent sm:h-auto sm:min-h-10"
											data-job-id={job.id}
											onClick={() => props.onSelect(job)}
											type="button"
										>
											<span
												class="block w-full truncate font-medium text-foreground leading-snug"
												title={jobTypeLabel(job.type)}
											>
												{jobTypeLabel(job.type)}
											</span>
											<span class="block w-full truncate font-mono font-normal text-muted-foreground text-xs leading-tight">
												{job.id.slice(0, 8)}
											</span>
										</Button>
									</TableCell>
									<TableCell
										class={
											props.compact
												? "px-2 py-2.5 whitespace-nowrap"
												: "px-2 py-2.5 whitespace-nowrap @lg/jobs-list:px-3"
										}
									>
										<JobStatusBadge status={job.status} />
									</TableCell>
									<TableCell
										class={
											props.compact
												? "hidden"
												: "hidden px-2 py-2.5 @2xl/jobs-list:table-cell @3xl/jobs-list:px-3"
										}
									>
										<JobProgress progress={job.progress} />
									</TableCell>
									<TableCell
										class={
											props.compact
												? "hidden"
												: "hidden truncate px-2 py-2.5 whitespace-nowrap text-muted-foreground text-xs tabular-nums @lg/jobs-list:table-cell @2xl/jobs-list:px-3"
										}
										title={formatDate(job.updatedAt, { includeTime: true })}
									>
										{formatDate(job.updatedAt, { includeTime: true })}
									</TableCell>
									<TableCell class="w-8 px-1 py-2 text-right">
										<ChevronRight
											aria-hidden="true"
											class={`ml-auto shrink-0 transition-transform motion-reduce:transition-none ${
												isSelected()
													? "text-primary"
													: "text-muted-foreground/70 group-hover/row:translate-x-0.5 group-hover/row:text-foreground"
											}`}
											size={16}
										/>
									</TableCell>
								</TableRow>
							);
						}}
					</For>
				</TableBody>
			</Table>
		</div>
	);
}
