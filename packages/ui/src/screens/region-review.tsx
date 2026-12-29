import type { MediaDetails } from "@solid-imager/core/media";
import type {
	ApproveRegions,
	RegionReviewItem,
	RegionReviewQuery,
} from "@solid-imager/core/tagging";
import { t } from "@solid-imager/i18n";
import { useQueryClient } from "@tanstack/solid-query";
import { useBlocker } from "@tanstack/solid-router";
import { createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import { useMediaRuntime } from "../media/media-runtime-context";
import { boxStyle } from "../media/region-box-editor";
import { RegionWorkspace } from "../media/region-workspace";
import {
	RegionWorkspaceProvider,
	useRegionWorkspace,
} from "../media/region-workspace-context";
import { Button } from "../primitives/button";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../primitives/checkbox";
import {
	searchQueryKeys,
	sourceMediaQueryKeys,
} from "../query-options/search-query";
type ReviewList = (
	query: RegionReviewQuery,
) => Promise<{ items: RegionReviewItem[]; hasMore: boolean }>;

type Status = RegionReviewQuery["status"];
type ReviewProps = {
	api: {
		listRegionReviews: ReviewList;
		startRegionDetection: (
			input: Record<string, never>,
		) => Promise<{ jobId: string; total: number }>;
		approveRegions: (input: ApproveRegions) => Promise<boolean>;
	};
	details: (input: {
		sourceId: string;
		mediaId: string;
	}) => Promise<MediaDetails>;
	close: () => void;
};

export function RegionReview(props: ReviewProps) {
	const runtime = useMediaRuntime();
	const client = useQueryClient();
	const [status, setStatus] = createSignal<Status>("ready");
	const [history, setHistory] = createSignal<string[]>([]);
	const [page, setPage] = createSignal<Awaited<ReturnType<ReviewList>>>({
		items: [],
		hasMore: false,
	});
	const [selected, setSelected] = createSignal<string[]>([]);
	const [error, setError] = createSignal("");
	const [busy, setBusy] = createSignal(false);
	const [batch, setBatch] =
		createSignal<
			Awaited<ReturnType<ReviewProps["api"]["startRegionDetection"]>>
		>();
	const [editor, setEditor] = createSignal<MediaDetails>();

	let disposed = false;
	onCleanup(() => {
		disposed = true;
	});
	const list: ReviewList = (query) => props.api.listRegionReviews(query);
	async function perform(task: () => Promise<void>) {
		setBusy(true);
		setError("");
		try {
			await task();
		} catch (e) {
			setError(String(e));
		} finally {
			setBusy(false);
		}
	}
	async function load(filter = status(), stack = history()) {
		const result = await list({ status: filter, after: stack.at(-1) });
		setStatus(filter);
		setHistory(stack);
		setPage(result);
		setSelected([]);
		setEditor(undefined);
	}
	onSettled(() => {
		void perform(() => load());
	});
	function start() {
		void perform(async () => {
			setBatch(await props.api.startRegionDetection({}));
			await load();
		});
	}
	async function approveImage(
		mediaId: string,
		sourceId: string,
		sourceRevision: string,
		candidates: ApproveRegions["candidates"],
	) {
		await props.api.approveRegions({ mediaId, sourceRevision, candidates });
		void client.invalidateQueries({
			queryKey: sourceMediaQueryKeys.forSource(sourceId),
			refetchType: "none",
		});
		void client.invalidateQueries({
			queryKey: searchQueryKeys.all(),
			refetchType: "none",
		});
	}
	function approve() {
		const targets = page().items.filter((item) =>
			selected().includes(item.mediaId),
		);
		void perform(async () => {
			const errors: string[] = [];
			for (const item of targets) {
				if (disposed || !item.sourceRevision) break;
				try {
					await approveImage(
						item.mediaId,
						item.sourceId,
						item.sourceRevision,
						item.boxes
							.filter((box) => box.state === "candidate")
							.map(({ id, revision }) => ({ id, revision })),
					);
				} catch (e) {
					errors.push(item.fileName + " — " + String(e));
				}
			}

			await load();
			setError(errors.join("\n"));
		});
	}
	function edit(item: RegionReviewItem) {
		void perform(async () => {
			setEditor(
				await props.details({ mediaId: item.mediaId, sourceId: item.sourceId }),
			);
		});
	}
	const nextItem = () =>
		page().items[
			page().items.findIndex((item) => item.mediaId === editor()?.id) + 1
		];
	return (
		<section class="flex h-full min-h-0 flex-col bg-background text-foreground">
			<Show when={error()}>
				<p
					role="alert"
					class="whitespace-pre-wrap break-words p-3 text-sm text-destructive"
				>
					{error()}
				</p>
			</Show>
			<Show
				when={editor()}
				keyed
				fallback={
					<>
						<header class="flex flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-3">
							<h1 class="mr-auto text-xl font-semibold">{t("review.title")}</h1>
							<Button size="sm" disabled={busy()} onClick={start}>
								{t("review.start")}
							</Button>
							<Show when={batch()}>
								{(job) => (
									<>
										<output class="text-sm">
											{t("review.queued", { count: String(job().total) })}
										</output>
										<Button
											variant="outline"
											size="sm"
											onClick={() => runtime.openJobs(job().jobId)}
										>
											{t("review.jobs")}
										</Button>
									</>
								)}
							</Show>
							<Button
								size="sm"
								variant="outline"
								disabled={busy()}
								onClick={props.close}
							>
								{t("actions.close")}
							</Button>
							<p class="w-full text-xs text-muted-foreground">
								{t("review.scope")}
							</p>
						</header>
						<div class="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
							<For each={["ready", "pending", "reviewed"] as const}>
								{(filter) => (
									<Button
										size="sm"
										variant={status() === filter ? "secondary" : "ghost"}
										aria-pressed={status() === filter}
										disabled={busy()}
										onClick={() => void perform(() => load(filter, []))}
									>
										{t(`review.${filter}`)}
									</Button>
								)}
							</For>
							<Button
								size="sm"
								variant="ghost"
								disabled={busy()}
								onClick={() => void perform(() => load())}
							>
								{t("actions.refresh")}
							</Button>
							<Show when={status() === "ready" && page().items.length}>
								<Checkbox
									disabled={busy()}
									checked={selected().length === page().items.length}
									onChange={(value) =>
										setSelected(
											value ? page().items.map((item) => item.mediaId) : [],
										)
									}
									class="flex items-center gap-2 text-sm"
								>
									<CheckboxControl />
									<CheckboxLabel>
										{t("searchScreen.selectAllLoadedItems")}
									</CheckboxLabel>
								</Checkbox>
								<Button
									size="sm"
									disabled={busy() || !selected().length}
									onClick={approve}
								>
									{t("review.approve", { count: String(selected().length) })}
								</Button>
							</Show>
							<div class="ml-auto flex gap-2">
								<Button
									variant="outline"
									size="sm"
									disabled={busy() || !history().length}
									onClick={() =>
										void perform(() => load(status(), history().slice(0, -1)))
									}
								>
									{t("actions.previous")}
								</Button>
								<Button
									variant="outline"
									size="sm"
									disabled={busy() || !page().hasMore}
									onClick={() => {
										const last = page().items.at(-1);
										if (last)
											void perform(() =>
												load(status(), [...history(), last.mediaId]),
											);
									}}
								>
									{t("actions.next")}
								</Button>
							</div>
						</div>
						<div
							class="min-h-0 flex-1 overflow-y-auto p-4"
							aria-busy={busy() ? "true" : "false"}
						>
							<Show
								when={page().items.length}
								fallback={
									<output class="py-8 text-center text-sm text-muted-foreground">
										{busy() ? t("status.loading") : t("review.empty")}
									</output>
								}
							>
								<div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
									<For each={page().items}>
										{(item) => (
											<div class="min-w-0">
												<ReviewImage
													item={item}
													busy={busy()}
													edit={() => edit(item)}
												/>
												<div class="mt-2 flex items-center gap-2 text-sm">
													<Show
														when={status() === "ready"}
														fallback={
															<span class="truncate">{item.fileName}</span>
														}
													>
														<Checkbox
															class="flex min-w-0 items-center gap-2"
															disabled={busy()}
															checked={selected().includes(item.mediaId)}
															onChange={(value) =>
																setSelected((ids) =>
																	value
																		? [...ids, item.mediaId]
																		: ids.filter((id) => id !== item.mediaId),
																)
															}
														>
															<CheckboxControl />
															<CheckboxLabel class="truncate">
																{item.fileName}
															</CheckboxLabel>
														</Checkbox>
													</Show>
													<Show when={item.sourceRevision}>
														<span class="ml-auto shrink-0 text-xs text-muted-foreground">
															{t("review.count", {
																count: String(item.boxes.length),
															})}
														</span>
													</Show>
												</div>
											</div>
										)}
									</For>
								</div>
							</Show>
						</div>
					</>
				}
			>
				{(media) => (
					<RegionWorkspaceProvider
						embedded
						media={() => media}
						runtime={runtime}
					>
						<ReviewEditor
							approve={
								status() === "ready"
									? (candidates) =>
											void perform(async () => {
												const current = page().items.find(
													(item) => item.mediaId === media.id,
												);
												if (!current?.sourceRevision) return;
												const next = nextItem();
												await approveImage(
													media.id,
													current.sourceId,
													current.sourceRevision,
													candidates,
												);
												if (next)
													setEditor(
														await props.details({
															mediaId: next.mediaId,
															sourceId: next.sourceId,
														}),
													);
												else await load();
											})
									: undefined
							}
							busy={busy()}
							back={() => void perform(() => load())}
							next={nextItem() ? () => edit(nextItem()) : undefined}
						/>
					</RegionWorkspaceProvider>
				)}
			</Show>
		</section>
	);
}

function ReviewEditor(props: {
	approve?: (candidates: ApproveRegions["candidates"]) => void;
	busy: boolean;
	back: () => void;
	next?: () => void;
}) {
	const workspace = useRegionWorkspace();
	if (!workspace) return null;
	const dirty = () => workspace.boxDirty() || workspace.dirty();
	useBlocker({ shouldBlockFn: dirty, enableBeforeUnload: dirty });
	const disabled = () =>
		props.busy || dirty() || workspace.busy() || workspace.mutating();
	return (
		<>
			<div class="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
				<Button
					variant="outline"
					size="sm"
					disabled={disabled()}
					onClick={props.back}
				>
					{t("review.title")}
				</Button>
				<h1 class="min-w-0 flex-1 truncate text-sm font-semibold">
					{workspace.media().fileName}
				</h1>
				<Button
					size="sm"
					disabled={disabled() || !props.next}
					onClick={() => props.next?.()}
				>
					{t("actions.next")}
				</Button>
				<Show when={props.approve}>
					<Button
						size="sm"
						disabled={disabled() || Boolean(workspace.error())}
						onClick={() =>
							props.approve?.(
								workspace
									.rows()
									.filter((row) => row.state === "candidate" && !row.stale)
									.map(({ id, revision }) => ({ id, revision })),
							)
						}
					>
						{t("review.approveNext")}
					</Button>
				</Show>
			</div>
			<div class="min-h-0 flex-1 overflow-y-auto">
				<RegionWorkspace />
			</div>
		</>
	);
}

function ReviewImage(props: {
	item: RegionReviewItem;
	busy: boolean;
	edit: () => void;
}) {
	const runtime = useMediaRuntime();
	const [ratio, setRatio] = createSignal(1);
	return (
		<button
			type="button"
			class="@container-size flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg focus-visible:ring-2 focus-visible:ring-ring"
			disabled={props.busy}
			onClick={props.edit}
		>
			<span
				class="region-image-bounds relative"
				style={{ "--region-aspect": ratio() }}
			>
				<img
					draggable="false"
					src={
						runtime.thumbnailUrl?.(props.item.sourceId, props.item.mediaId) ??
						runtime.contentUrl(props.item.sourceId, props.item.mediaId)
					}
					alt={props.item.fileName}
					loading="lazy"
					class="pointer-events-none block h-full w-full select-none object-contain"
					onLoad={(event) => {
						const image = event.currentTarget;
						setRatio(image.naturalWidth / image.naturalHeight);
					}}
				/>
				<For each={props.item.boxes}>
					{(box) => (
						<span
							class={
								box.state === "candidate"
									? "region-box absolute border-2 border-primary"
									: "region-box absolute border-2 border-dashed border-foreground"
							}
							style={{ "--region-box": boxStyle(box) }}
						/>
					)}
				</For>
			</span>
		</button>
	);
}
