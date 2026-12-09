import Ban from "@lucide/solid/icons/ban";
import CircleAlert from "@lucide/solid/icons/triangle-exclamation-point";
import CircleCheck from "@lucide/solid/icons/circle-check";
import Clock3 from "@lucide/solid/icons/clock-3";
import RotateCcw from "@lucide/solid/icons/rotate-ccw";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Button } from "../../primitives/button";
import { Progress } from "../../primitives/progress";
import type { MockJob } from "./mock-data";
import { MOCK_JOBS } from "./mock-data";

type JobFilter = "active" | "all" | "completed" | "failed";

export function jobStatusLabel(status: MockJob["status"]) {
	switch (status) {
		case "running":
			return "Running";
		case "queued":
			return "Queued";
		case "failed":
			return "Failed";
		case "completed":
			return "Completed";
	}
}

export function JobStatus(props: { status: MockJob["status"] }) {
	return (
		<span
			class={`inline-flex h-6 items-center gap-1.5 rounded-full px-2 font-medium text-label-sm ${
				props.status === "running"
					? "bg-muted text-primary"
					: props.status === "queued"
						? "bg-muted text-muted-foreground"
						: props.status === "failed"
							? "bg-muted text-destructive"
							: "bg-muted text-muted-foreground"
			}`}
		>
			<Show when={props.status === "running"}>
				<span
					aria-hidden="true"
					class="size-1.5 animate-pulse rounded-full bg-current motion-reduce:animate-none"
				/>
			</Show>
			{jobStatusLabel(props.status)}
		</span>
	);
}

export function JobsScreen() {
	const [filter, setFilter] = createSignal<JobFilter>("all");
	const [selectedId, setSelectedId] = createSignal(MOCK_JOBS[0].id);
	const filteredJobs = createMemo(() => {
		switch (filter()) {
			case "active":
				return MOCK_JOBS.filter(
					(job) => job.status === "running" || job.status === "queued",
				);
			case "failed":
				return MOCK_JOBS.filter((job) => job.status === "failed");
			case "completed":
				return MOCK_JOBS.filter((job) => job.status === "completed");
			case "all":
				return MOCK_JOBS;
		}
	});
	const selectedJob = () =>
		MOCK_JOBS.find((job) => job.id === selectedId()) ?? MOCK_JOBS[0];
	const progress = (job: MockJob) =>
		job.total === 0 ? 0 : Math.round((job.completed / job.total) * 100);
	const changeFilter = (nextFilter: JobFilter) => {
		setFilter(nextFilter);
		const firstMatch = (() => {
			switch (nextFilter) {
				case "active":
					return MOCK_JOBS.find(
						(job) => job.status === "running" || job.status === "queued",
					);
				case "failed":
					return MOCK_JOBS.find((job) => job.status === "failed");
				case "completed":
					return MOCK_JOBS.find((job) => job.status === "completed");
				case "all":
					return MOCK_JOBS[0];
			}
		})();
		if (firstMatch) setSelectedId(firstMatch.id);
	};

	return (
		<section class="flex min-h-0 min-w-0 flex-col bg-background">
			<header class="border-border border-b bg-background px-6 py-5">
				<div class="flex flex-wrap items-start justify-between gap-3">
					<div>
						<p class="font-medium text-primary text-xs">Workspace</p>
						<h1 class="mt-1 font-semibold text-foreground text-xl">Jobs</h1>
						<p class="mt-1 text-muted-foreground text-sm">
							バックグラウンド処理の進捗、失敗、履歴を確認します。
						</p>
					</div>
					<div class="flex items-center gap-2 rounded-md border border-border bg-white px-3 py-2 text-muted-foreground text-xs">
						<span class="size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
						Live updates
					</div>
				</div>
			</header>

			<div class="grid min-h-0 flex-1 xl:grid-cols-detail-sidebar">
				<div class="min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 scrollbar-stable">
					<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
						<div class="flex flex-wrap gap-1 rounded-md bg-muted p-1">
							<For
								each={
									[
										{ label: "All", value: "all" },
										{ label: "Active", value: "active" },
										{ label: "Failed", value: "failed" },
										{ label: "Completed", value: "completed" },
									] as const
								}
							>
								{(option) => (
									<Button
										aria-pressed={filter() === option.value ? "true" : "false"}
										class={`h-8 px-3 text-xs shadow-none ${
											filter() === option.value
												? "bg-white text-foreground"
												: "text-muted-foreground"
										}`}
										onClick={() => changeFilter(option.value)}
										size="sm"
										variant="ghost"
									>
										{option.label}
									</Button>
								)}
							</For>
						</div>
						<p class="text-muted-foreground text-xs">
							{filteredJobs().length} jobs
						</p>
					</div>

					<div class="overflow-hidden rounded-lg border border-border bg-white">
						<For each={filteredJobs()}>
							{(job) => (
								<article
									class={`border-border border-b p-4 last:border-b-0 ${
										selectedId() === job.id ? "bg-muted" : ""
									}`}
								>
									<div class="flex min-w-0 items-start gap-3">
										<button
											aria-pressed={selectedId() === job.id ? "true" : "false"}
											class="min-w-0 flex-1 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
											onClick={() => setSelectedId(job.id)}
											type="button"
										>
											<span class="flex flex-wrap items-center gap-2">
												<strong class="min-w-0 truncate font-medium text-foreground text-sm">
													{job.name}
												</strong>
												<JobStatus status={job.status} />
											</span>
											<span class="mt-1 block text-muted-foreground text-xs">
												{job.source} · {job.type} · {job.started}
											</span>
										</button>
										<Show when={job.status === "failed"}>
											<Button class="h-8 px-2" size="sm" variant="outline">
												<RotateCcw aria-hidden="true" size={14} />
												Retry
											</Button>
										</Show>
									</div>
									<Show when={job.status === "running"}>
										<div aria-atomic="true" aria-live="polite" class="mt-3">
											<div class="mb-1.5 flex justify-between text-muted-foreground text-label-sm">
												<span>{progress(job)}%</span>
												<span>
													{job.completed} / {job.total}
												</span>
											</div>
											<Progress
												aria-label={`${job.name}の進捗`}
												class="h-1.5 bg-muted-foreground [&>div>div]:bg-primary [&>div]:bg-muted-foreground"
												value={progress(job)}
											/>
										</div>
									</Show>
									<Show when={job.error}>
										<p class="mt-3 flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-destructive text-xs">
											<CircleAlert
												aria-hidden="true"
												class="mt-0.5 shrink-0"
												size={14}
											/>
											{job.error}
										</p>
									</Show>
								</article>
							)}
						</For>
					</div>
				</div>

				<aside
					aria-label="選択中のジョブ"
					class="hidden min-h-0 overflow-y-auto overscroll-contain border-border border-l bg-background p-5 xl:block"
				>
					<div class="flex items-start justify-between gap-3">
						<div class="min-w-0">
							<p class="text-muted-foreground text-xs">選択中のジョブ</p>
							<h2 class="mt-1 truncate font-semibold text-foreground text-base">
								{selectedJob().name}
							</h2>
						</div>
						<JobStatus status={selectedJob().status} />
					</div>

					<dl class="mt-5 space-y-3 border-border border-y py-4 text-xs">
						<div class="flex justify-between gap-3">
							<dt class="text-muted-foreground">Source</dt>
							<dd class="text-right font-medium text-foreground">
								{selectedJob().source}
							</dd>
						</div>
						<div class="flex justify-between gap-3">
							<dt class="text-muted-foreground">Type</dt>
							<dd class="text-right text-foreground">{selectedJob().type}</dd>
						</div>
						<div class="flex justify-between gap-3">
							<dt class="text-muted-foreground">Started</dt>
							<dd class="text-right text-foreground">
								{selectedJob().started}
							</dd>
						</div>
						<div class="flex justify-between gap-3">
							<dt class="text-muted-foreground">Job ID</dt>
							<dd class="truncate text-right font-mono text-foreground">
								{selectedJob().id}
							</dd>
						</div>
					</dl>

					<section class="mt-5">
						<h3 class="font-medium text-foreground text-sm">Batch progress</h3>
						<div class="mt-3 grid grid-cols-3 gap-2 text-center">
							<div class="rounded-md bg-muted p-3">
								<CircleCheck
									aria-hidden="true"
									class="mx-auto text-primary"
									size={16}
								/>
								<strong class="mt-1 block text-foreground text-sm">
									{selectedJob().completed}
								</strong>
								<span class="text-muted-foreground text-label-xs">Done</span>
							</div>
							<div class="rounded-md bg-muted p-3">
								<Clock3
									aria-hidden="true"
									class="mx-auto text-muted-foreground"
									size={16}
								/>
								<strong class="mt-1 block text-foreground text-sm">
									{Math.max(selectedJob().total - selectedJob().completed, 0)}
								</strong>
								<span class="text-muted-foreground text-label-xs">
									Remaining
								</span>
							</div>
							<div class="rounded-md bg-muted p-3">
								<CircleAlert
									aria-hidden="true"
									class="mx-auto text-destructive"
									size={16}
								/>
								<strong class="mt-1 block text-foreground text-sm">
									{selectedJob().status === "failed" ? 1 : 0}
								</strong>
								<span class="text-muted-foreground text-label-xs">Failed</span>
							</div>
						</div>
					</section>

					<div class="mt-5 space-y-2">
						<Show when={selectedJob().status === "failed"}>
							<Button class="w-full">
								<RotateCcw aria-hidden="true" size={15} />
								Retry job
							</Button>
						</Show>
						<Show
							when={
								selectedJob().status === "queued" ||
								selectedJob().status === "running"
							}
						>
							<Button class="w-full" variant="outline">
								<Ban aria-hidden="true" size={15} />
								Cancel job
							</Button>
						</Show>
					</div>
				</aside>
			</div>
		</section>
	);
}
