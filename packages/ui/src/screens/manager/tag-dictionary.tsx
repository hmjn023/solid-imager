import type {
	RelationSelection,
	RelationTarget,
} from "../../media/bulk-relations";
import { useMediaRuntime } from "../../media/media-runtime-context";
import { Input } from "../../primitives/input";
import { cn } from "../../utils/cn";
import { readQueryData } from "../../shared/query-state";
import type {
	TagDictionarySource,
	TagDictionaryStatus,
} from "@solid-imager/core/tags";
import { getLocale, t, type StaticMessageKey } from "@solid-imager/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import { Link } from "@tanstack/solid-router";
import {
	createMemo,
	createSignal,
	untrack,
	createUniqueId,
	For,
	Show,
} from "solid-js";
import { isServer } from "@solidjs/web";
import { ErrorState } from "../../primitives/async-state";
import { Button } from "../../primitives/button";
import { Card } from "../../primitives/card";
import {
	type JobEventStreamFactory,
	useBatchJobEvents,
} from "../../hooks/use-batch-job-events";
import { StatusBadge } from "../../primitives/status-badge";
import { TagDictionaryBrowser } from "../../search/tag-dictionary-browser";
import {
	searchQueryKeys,
	sourceMediaQueryKeys,
} from "../../query-options/search-query";
import {
	TAG_DICTIONARY_QUERY_KEY,
	tagsQueryKeys,
} from "../../query-options/tags-query";
import { Clock3, Download, RefreshCw } from "../../workspace/icons";
import {
	LegacyTagMigration,
	type LegacyTagMigrationActions,
} from "./legacy-tag-migration";
import { ManagerSectionHeader } from "./section-header";
import { formatDate } from "./utils";

export type TagDictionaryActions = LegacyTagMigrationActions & {
	dictionaryStatus: () => Promise<TagDictionaryStatus>;
	dictionaryRefresh: () => Promise<{ jobId: string | null }>;
	openJobEvents: JobEventStreamFactory;
};

const STATUS_QUERY_KEY = [...TAG_DICTIONARY_QUERY_KEY, "status"] as const;
const JOB_LABELS = {
	pending: "status.queued",
	in_progress: "status.inProgress",
	completed: "status.completed",
	failed: "status.failed",
	cancelled: "status.cancelled",
} satisfies Record<
	NonNullable<TagDictionaryStatus["job"]>["status"],
	StaticMessageKey
>;
const SOURCES = [
	{
		id: "tags",
		labelKey: "tagDictionary.tagsSource",
		url: "https://github.com/PYU224/tagdb-updater",
	},
	{
		id: "wiki",
		labelKey: "tagDictionary.wikiSource",
		url: "https://huggingface.co/datasets/patvessel/danbooru-wiki-2606",
	},
	{
		id: "attributes",
		labelKey: "tagDictionary.attributesSource",
		url: "https://huggingface.co/datasets/StoryAura/Danbooru-Dataset-csv",
	},
	{
		id: "character_ips",
		labelKey: "tagDictionary.characterIpsSource",
		url: "https://huggingface.co/datasets/StoryAura/Danbooru-Dataset-csv",
	},
] as const satisfies readonly {
	id: TagDictionarySource;
	labelKey: StaticMessageKey;
	url: string;
}[];

type TagMediaProps = {
	selectedTag?: RelationTarget;
	onSelectMedia: (target: RelationSelection) => void;
};
function LibraryTags(props: TagMediaProps) {
	const { queries } = useMediaRuntime();
	const tags = useQuery(queries.tagsQueryOptions);
	const [query, setQuery] = createSignal(
		untrack(() => props.selectedTag?.name ?? ""),
	);
	const [selectedId, setSelectedId] = createSignal(
		untrack(() => props.selectedTag?.id),
	);
	const [limit, setLimit] = createSignal(40);
	const matches = createMemo(() => {
		const text = query().trim().toLocaleLowerCase();
		return (readQueryData(tags) ?? []).filter((tag) =>
			tag.name.toLocaleLowerCase().includes(text),
		);
	});
	const selected = createMemo(() =>
		matches().find((tag) => tag.id === selectedId()),
	);
	return (
		<Card class="space-y-3 p-4">
			<h3 class="text-base font-semibold">{t("relations.libraryTags")}</h3>
			<Input
				type="search"
				aria-label={t("relations.libraryTags")}
				placeholder={t("relations.filter")}
				value={query()}
				onInput={(event) => {
					setQuery(event.currentTarget.value);
					setSelectedId(undefined);
					setLimit(40);
				}}
			/>
			<div class="flex max-h-40 flex-wrap gap-1 overflow-y-auto">
				<Show when={tags.isError}>
					<Button variant="outline" onClick={() => void tags.refetch()}>
						{t("actions.retry")}
					</Button>
				</Show>
				<Show when={!tags.isError && !matches().length}>
					<p class="text-sm text-muted-foreground">
						{tags.isPending ? t("status.loading") : t("relations.empty")}
					</p>
				</Show>
				<For each={matches().slice(0, limit())}>
					{(tag) => (
						<Button
							class="max-w-full"
							size="sm"
							variant={selectedId() === tag.id ? "default" : "outline"}
							aria-pressed={selectedId() === tag.id}
							onClick={() => setSelectedId(tag.id)}
						>
							<span class="truncate">{tag.name}</span>
						</Button>
					)}
				</For>
				<Show when={matches().length > limit()}>
					<Button
						size="sm"
						variant="ghost"
						onClick={() => setLimit((n) => n + 40)}
					>
						{t("actions.loadMore")}
					</Button>
				</Show>
			</div>
			<Show when={selected()}>
				{(tag) => {
					const select = (unlink: boolean) =>
						props.onSelectMedia({
							kind: "tags",
							id: tag().id,
							name: tag().name,
							unlink,
						});
					return (
						<div class="flex flex-wrap items-center gap-2">
							<strong class="min-w-0 truncate text-sm">{tag().name}</strong>
							<Button size="sm" onClick={() => select(false)}>
								{t("relations.addMedia")}
							</Button>
							<Button size="sm" variant="outline" onClick={() => select(true)}>
								{t("relations.unlink")}
							</Button>
						</div>
					);
				}}
			</Show>
		</Card>
	);
}
export function TagDictionaryPanel(
	props: TagMediaProps & { actions: TagDictionaryActions },
) {
	const titleId = createUniqueId();
	const searchTitleId = createUniqueId();
	const client = useQueryClient();
	const status = useQuery(() => ({
		queryKey: STATUS_QUERY_KEY,
		queryFn: () => props.actions.dictionaryStatus(),
		enabled: !isServer,
	}));
	const invalidate = () =>
		client.invalidateQueries({ queryKey: TAG_DICTIONARY_QUERY_KEY });
	const invalidateLibrary = () => {
		for (const queryKey of [
			tagsQueryKeys.all(),
			searchQueryKeys.all(),
			sourceMediaQueryKeys.all(),
			["mediaDetails"],
			["relatedMedia"],
		])
			void client.invalidateQueries({ queryKey });
	};
	const refresh = useMutation(() => ({
		mutationFn: () => props.actions.dictionaryRefresh(),
		onSuccess: invalidate,
	}));
	let lastLibraryRefresh: string | undefined;
	const refreshLibraryFor = (id: string | null) => {
		if (id && id !== lastLibraryRefresh) {
			lastLibraryRefresh = id;
			invalidateLibrary();
		}
	};
	const jobId = () => readQueryData(status)?.job?.id ?? null;
	const finish = () => {
		refreshLibraryFor(jobId());
		void invalidate();
	};
	useBatchJobEvents(
		jobId,
		{
			handleJobProgress: () => void invalidate(),
			handleJobCompleted: finish,
			handleJobFailed: finish,
			handleJobCancelled: finish,
		},
		(signal) => props.actions.openJobEvents(signal),
		{
			subscribeImmediately: true,
			onConnected: invalidate,
			onEvent: (event) => {
				if (
					event.event === "job-progress" &&
					event.data.created &&
					event.data.jobId !== jobId()
				)
					void invalidate();
			},
		},
	);
	// The persisted job outcome also covers terminal events missed while disconnected.
	createEffect(
		() => {
			const job = readQueryData(status)?.job;
			if (job && job.status !== "pending" && job.status !== "in_progress") {
				return job.id;
			}
		},
		(id) => {
			if (id) refreshLibraryFor(id);
		},
	);
	const active = () =>
		readQueryData(status)?.job?.status === "pending" ||
		readQueryData(status)?.job?.status === "in_progress";
	const snapshotFor = (source: TagDictionarySource) =>
		readQueryData(status)?.snapshots.find(
			(snapshot) => snapshot.source === source,
		);
	const installed = () => Boolean(snapshotFor("tags"));

	return (
		<section aria-labelledby={titleId} class="space-y-5">
			<ManagerSectionHeader
				actions={
					<Button
						type="button"
						class="min-h-11 w-full sm:min-h-9 sm:w-auto"
						disabled={!readQueryData(status) || refresh.isPending || active()}
						onClick={() =>
							void refresh.mutate().catch(() => {
								/* The mutation reports the error in the UI. */
							})
						}
					>
						<Show when={installed()} fallback={<Download size={16} />}>
							<RefreshCw size={16} />
						</Show>
						{t(installed() ? "tagDictionary.refresh" : "tagDictionary.install")}
					</Button>
				}
				description={t("tagDictionary.importDescription")}
				title={t("tagDictionary.title")}
				titleId={titleId}
			/>
			<LibraryTags
				selectedTag={props.selectedTag}
				onSelectMedia={props.onSelectMedia}
			/>

			<Card class="@container min-w-0 overflow-hidden rounded-md border border-border bg-card shadow-none">
				<Show when={status.isError}>
					<div class="p-4">
						<ErrorState
							title={t("tagDictionary.statusError")}
							onRetry={() => void status.refetch()}
						/>
					</div>
				</Show>

				<div aria-live="polite" aria-atomic="true">
					<Show when={status.isPending || refresh.isPending || refresh.isError}>
						<p
							class={cn("border-b px-4 py-3 text-sm text-muted-foreground", {
								"bg-error text-destructive": refresh.isError,
							})}
						>
							{t(
								refresh.isError
									? "tagDictionary.refreshError"
									: refresh.isPending
										? "tagDictionary.requestingRefresh"
										: "status.loading",
							)}
						</p>
					</Show>
					<Show when={readQueryData(status)?.job}>
						{(job) => (
							<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-muted px-4 py-3 text-sm">
								<div class="min-w-0 space-y-1">
									<div class="flex flex-wrap items-center gap-2">
										<Clock3 size={16} class="text-muted-foreground" />
										<span class="font-medium">
											{t("tagDictionary.refreshJob")}
										</span>
										<StatusBadge status={job().status}>
											{t(JOB_LABELS[job().status])}
										</StatusBadge>
									</div>
									<p class="text-xs text-muted-foreground">
										{t("tagDictionary.jobUpdatedAt", {
											date: formatDate(job().updatedAt, { includeTime: true }),
										})}
									</p>
									<Show when={job().error}>
										<p class="wrap-anywhere text-destructive">{job().error}</p>
									</Show>
								</div>
								<Button
									as={Link}
									href={`/jobs?jobId=${encodeURIComponent(job().id)}`}
									variant="outline"
									size="sm"
									class="min-h-11 bg-card @sm:min-h-9"
								>
									{t("jobsScreen.jobDetails")}
								</Button>
							</div>
						)}
					</Show>
				</div>

				<Show when={readQueryData(status)}>
					<dl class="grid divide-y @3xl:grid-cols-4 @3xl:divide-x @3xl:divide-y-0">
						<For each={SOURCES}>
							{(source) => (
								<div class="min-w-0 space-y-1 p-4">
									<dt>
										<a
											class="inline-flex min-h-11 items-center rounded-sm text-sm font-medium decoration-border underline underline-offset-4 hover:text-primary hover:decoration-current focus-visible:outline-2 focus-visible:outline-ring @sm:min-h-9"
											href={source.url}
											target="_blank"
											rel="noreferrer"
										>
											{t(source.labelKey)}
										</a>
									</dt>
									<dd class="space-y-2 text-muted-foreground">
										<Show
											when={snapshotFor(source.id)}
											fallback={
												<StatusBadge tone="neutral">
													{t("tagDictionary.notInstalled")}
												</StatusBadge>
											}
										>
											{(snapshot) => (
												<>
													<StatusBadge tone="success">
														{t("tagDictionary.installed")}
													</StatusBadge>
													<p class="wrap-anywhere text-xs">
														{t("tagDictionary.snapshotStatus", {
															version:
																source.id === "tags"
																	? formatDate(snapshot().version)
																	: snapshot().version,
															count:
																snapshot().count.toLocaleString(getLocale()),
															date: formatDate(snapshot().installedAt, {
																includeTime: true,
															}),
														})}
													</p>
												</>
											)}
										</Show>
									</dd>
								</div>
							)}
						</For>
					</dl>
					<Show when={installed()}>
						<p class="border-t px-4 py-3 text-xs text-muted-foreground">
							{t("tagDictionary.schedule")}
						</p>
					</Show>
				</Show>
			</Card>
			<Show when={installed()}>
				<LegacyTagMigration
					actions={props.actions}
					onMigrated={() => {
						void invalidate();
						invalidateLibrary();
					}}
				/>
				<section aria-labelledby={searchTitleId} class="space-y-3">
					<h3 class="text-base font-semibold" id={searchTitleId}>
						{t("tagDictionary.searchTitle")}
					</h3>
					<TagDictionaryBrowser api={props.actions} />
				</section>
			</Show>
		</section>
	);
}

import { createEffect } from "solid-js";
