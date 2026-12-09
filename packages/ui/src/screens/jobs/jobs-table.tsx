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

export function JobsTable(props: {
	compact: boolean;
	jobs: JobDto[];
	onSelect: (job: JobDto) => void;
	onToggleSelect: (jobId: string) => void;
	buildThumbnailUrl: (args: BuildThumbnailUrlArgs) => string;
	selectedJobId: string | null;
	selectedJobIds: ReadonlySet<string>;
}) {
	// Own the row objects so reconciliation never mutates query-cache data.
	const copyJobs = () => structuredClone(snapshot(props.jobs));
	const rows = createProjection(() => ({ jobs: copyJobs() }), {
		jobs: [] as JobDto[],
	});
	return (
		<div class="overflow-hidden rounded-md border border-border bg-card">
			{/* Live progress must not resize columns and rewrap neighboring rows. */}
			<Table
				class={
					props.compact
						? "table-fixed text-left [&_th:first-child]:hidden [&_td:first-child]:hidden [&_th:nth-child(2)]:hidden [&_td:nth-child(2)]:hidden [&_th:nth-child(5)]:hidden [&_td:nth-child(5)]:hidden [&_th:nth-child(6)]:hidden [&_td:nth-child(6)]:hidden"
						: "min-w-table-wide table-fixed text-left"
				}
			>
				<TableCaption class="sr-only">
					{t("jobsScreen.jobListValueJobs", {
						value0: String(props.jobs.length),
					})}
				</TableCaption>
				<TableHeader class="border-border border-b bg-muted text-xs text-muted-foreground">
					<TableRow class="hover:bg-transparent">
						<TableHead class="h-auto w-12 px-2 py-3" scope="col">
							<span class="sr-only">{t("jobsScreen.select")}</span>
						</TableHead>
						<TableHead class="h-auto w-20 px-2 py-3" scope="col">
							{t("jobsScreen.target")}
						</TableHead>
						<TableHead class="h-auto px-4 py-3" scope="col">
							{t("jobsScreen.type")}
						</TableHead>
						<TableHead class="h-auto w-32 px-4 py-3" scope="col">
							{t("jobsScreen.status")}
						</TableHead>
						<TableHead class="h-auto w-48 px-4 py-3" scope="col">
							{t("jobsScreen.progress")}
						</TableHead>
						<TableHead class="h-auto w-48 px-4 py-3" scope="col">
							{t("jobsScreen.updated")}
						</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					<For each={rows.jobs}>
						{(job) => (
							<TableRow
								class={
									props.selectedJobId === job.id
										? "bg-accent hover:bg-accent"
										: undefined
								}
								data-selected={props.selectedJobId === job.id}
							>
								<TableCell class="px-2 py-2 [&:has([role=checkbox])]:pr-2">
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
								<TableCell class="px-2 py-2">
									<div class="flex size-12 items-center justify-center overflow-hidden rounded-sm text-xs">
										<JobThumbnail
											alt={t("jobsScreen.targetMediaForValueJob", {
												value0: String(jobTypeLabel(job.type)),
											})}
											buildUrl={props.buildThumbnailUrl}
											class="size-12 shrink-0 rounded-sm object-cover"
											height={48}
											job={job}
											width={48}
										/>
									</div>
								</TableCell>
								<TableCell class="px-2 py-2">
									<Button
										aria-label={t("jobsScreen.valueJobValue", {
											value0: String(jobTypeLabel(job.type)),
											value1: String(job.id),
										})}
										aria-pressed={props.selectedJobId === job.id}
										variant="ghost"
										class="h-auto w-full flex-col items-start gap-0 px-2 py-2 text-left"
										data-job-id={job.id}
										onClick={() => props.onSelect(job)}
										type="button"
									>
										<span
											class="max-w-full truncate"
											title={jobTypeLabel(job.type)}
										>
											{jobTypeLabel(job.type)}
										</span>
										<span class="mt-0.5 font-normal text-muted-foreground text-xs">
											{job.id.slice(0, 8)}
										</span>
									</Button>
								</TableCell>
								<TableCell class="px-4 py-3 whitespace-nowrap">
									<JobStatusBadge status={job.status} />
								</TableCell>
								<TableCell class="px-4 py-3">
									<JobProgress progress={job.progress} />
								</TableCell>
								<TableCell class="px-4 py-3 whitespace-nowrap text-muted-foreground tabular-nums">
									{formatDate(job.updatedAt, { includeTime: true })}
								</TableCell>
							</TableRow>
						)}
					</For>
				</TableBody>
			</Table>
		</div>
	);
}
