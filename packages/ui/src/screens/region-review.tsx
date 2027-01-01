import type { MediaDetails } from "@solid-imager/core/media";
import type {
	ApproveRegions,
	RegionReviewItem,
	RegionReviewQuery,
	RegionReviewPage,
	RegionReviewLocation,
} from "@solid-imager/core/tagging";
import ArrowLeft from "@lucide/solid/icons/arrow-left";
import { t } from "@solid-imager/i18n";
import { useQueryClient } from "@tanstack/solid-query";
import { useBlocker } from "@tanstack/solid-router";
import { createHotkey } from "@tanstack/solid-hotkeys";
import { useShortcutPreferences } from "../shortcuts/preferences-provider";
import {
	createEffect,
	createMemo,
	untrack,
	createSignal,
	For,
	onCleanup,
	onSettled,
	Show,
} from "solid-js";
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
type ReviewList = (query: RegionReviewQuery) => Promise<RegionReviewPage>;
type Status = RegionReviewQuery["status"];
type ReviewProps = {
	location: RegionReviewLocation;
	navigate: (location: RegionReviewLocation, replace: boolean) => Promise<void>;
	activeDetection: () => Promise<string | undefined>;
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

function locationKey(location: RegionReviewLocation) {
	return [location.status, location.page ?? 1, location.image].join("/");
}

// An explicit selection belongs to this tab and this revision of the original image.
function createReviewSelection() {
	const choices = new Map<string, boolean>();
	function key(mediaId: string, revision: string) {
		return `solid-imager:review:selection:${mediaId}:${revision}`;
	}
	function remember(mediaId: string, revision: string, value?: boolean) {
		const id = key(mediaId, revision);
		if (value === undefined) choices.delete(id);
		else choices.set(id, value);
		try {
			if (value === undefined) sessionStorage.removeItem(id);
			else sessionStorage.setItem(id, String(value));
		} catch {
			// Storage may be disabled. Keep the in-memory choice until the screen closes.
		}
	}
	function checked(item: RegionReviewItem) {
		if (!item.sourceRevision) return false;
		const id = key(item.mediaId, item.sourceRevision);
		if (!choices.has(id)) {
			try {
				const saved = sessionStorage.getItem(id);
				if (saved === "true" || saved === "false")
					choices.set(id, saved === "true");
			} catch {
				/* No explicit selection in memory. */
			}
		}
		return choices.get(id) === true;
	}
	return { remember, checked };
}

export function RegionReview(props: ReviewProps) {
	const runtime = useMediaRuntime();
	const client = useQueryClient();
	const [status, setStatus] = createSignal<Status>("ready");
	const [page, setPage] = createSignal<RegionReviewPage>({
		items: [],
		hasMore: false,
		page: 1,
		pageSize: 24,
		counts: { pending: 0, ready: 0, reviewed: 0 },
	});
	const nextStatus = () =>
		(["ready", "pending", "reviewed"] as const).find(
			(filter) => filter !== status() && page().counts[filter] > 0,
		);
	const selection = createReviewSelection();
	const [selected, setSelected] = createSignal<string[]>([]);
	function updateSelection(items: RegionReviewItem[], checked: boolean) {
		for (const item of items) {
			if (item.sourceRevision)
				selection.remember(item.mediaId, item.sourceRevision, checked);
		}
		setSelected(
			page()
				.items.filter(selection.checked)
				.map((item) => item.mediaId),
		);
	}
	const [error, setError] = createSignal("");
	const [busy, setBusy] = createSignal(false);
	const [batch, setBatch] = createSignal<{ jobId: string; total?: number }>();
	const [editor, setEditor] = createSignal<MediaDetails>();
	const [lastImage, setLastImage] = createSignal<string>();
	let listElement: HTMLDivElement | undefined;
	let scrollTop = 0;
	let disposed = false;
	let generation = 0;
	let targetLocation = "";
	let timer: ReturnType<typeof setTimeout> | undefined;
	onCleanup(() => {
		disposed = true;
		generation++;
		clearTimeout(timer);
	});
	const index = () =>
		page().items.findIndex((item) => item.mediaId === editor()?.id);
	const offset = () => (page().page - 1) * page().pageSize;
	const total = () => page().counts[status()];
	const hasNext = () => index() + 1 < page().items.length || page().hasMore;
	const progress = () =>
		t("review.progress", {
			reviewed: String(page().counts.reviewed),
			total: String(
				page().counts.pending + page().counts.ready + page().counts.reviewed,
			),
			remaining: String(page().counts.ready + page().counts.pending),
		});
	async function perform(
		task: () => Promise<void>,
		mode: "action" | "navigation" = "action",
	) {
		if (disposed || (mode === "action" && busy())) return;
		if (mode === "navigation") generation++;
		const token = generation;
		setBusy(true);
		setError("");
		try {
			await task();
		} catch (e) {
			if (token === generation) setError(String(e));
		} finally {
			if (token === generation) setBusy(false);
		}
	}
	async function show(
		filter: Status,
		result: RegionReviewPage,
		item?: RegionReviewItem,
		push = false,
	) {
		const token = generation;
		const details = item
			? await props.details({ mediaId: item.mediaId, sourceId: item.sourceId })
			: undefined;
		if (token !== generation) return;
		const samePage = filter === status() && result.page === page().page;
		if (!samePage) {
			scrollTop = 0;
			setLastImage(undefined);
			if (listElement) listElement.scrollTop = 0;
		}
		if (item) setLastImage(item.mediaId);
		setSelected(
			filter === "ready"
				? result.items.filter(selection.checked).map((row) => row.mediaId)
				: [],
		);
		setStatus(filter);
		setPage(result);
		setEditor(details);
		const location = {
			status: filter,
			page: result.page,
			image: item?.mediaId,
		};
		targetLocation = locationKey(location);
		if (targetLocation !== locationKey(props.location))
			await props.navigate(location, !push);
	}
	async function load(filter = status(), number = page().page, image?: string) {
		const token = generation;
		const result = await props.api.listRegionReviews({
			status: filter,
			page: number,
			image,
		});
		if (token !== generation) return;
		await show(
			filter,
			result,
			result.items.find((item) => item.mediaId === image),
		);
	}
	createEffect(
		() => locationKey(props.location),
		(key) => {
			// Router transitions may emit the same location again before the list arrives.
			if (key === targetLocation) return;
			targetLocation = key;
			untrack(() => {
				const { status, page, image } = props.location;
				void perform(() => load(status, page, image), "navigation");
			});
		},
	);
	function edit(item: RegionReviewItem) {
		scrollTop = listElement?.scrollTop ?? 0;
		void perform(() => show(status(), page(), item, true));
	}
	function move(direction: 1 | -1) {
		void perform(async () => {
			const item = page().items[index() + direction];
			if (item) return show(status(), page(), item);
			const token = generation;
			const result = await props.api.listRegionReviews({
				status: status(),
				page: page().page + direction,
			});
			if (token !== generation) return;
			await show(
				status(),
				result,
				result.page === page().page
					? undefined
					: result.items.at(direction === 1 ? 0 : -1),
			);
		});
	}

	// Reconcile with the server even if a short job completed before the first poll.
	async function checkDetection() {
		const observed = batch();
		try {
			const jobId = await props.activeDetection();
			if (disposed || observed !== batch()) return;
			if (jobId) {
				if (jobId !== observed?.jobId) setBatch({ jobId });
			} else if (observed && !busy()) {
				setBatch(undefined);
				// Leaving the editor always fetches a fresh list. Never replace an unsaved edit.
				if (!editor()) await perform(() => load());
			}
		} catch {
			// A temporary connection failure must not lose the job being tracked.
		} finally {
			if (!disposed && batch()) {
				clearTimeout(timer);
				timer = setTimeout(checkDetection, 2000);
			}
		}
	}
	onSettled(() => {
		void checkDetection();
	});
	function start() {
		void perform(async () => {
			const job = await props.api.startRegionDetection({});
			setBatch(job);
			clearTimeout(timer);
			timer = setTimeout(checkDetection, 1000);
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
		selection.remember(mediaId, sourceRevision);
		void client.invalidateQueries({
			queryKey: sourceMediaQueryKeys.forSource(sourceId),
			refetchType: "none",
		});
		void client.invalidateQueries({
			queryKey: searchQueryKeys.all(),
			refetchType: "none",
		});
	}
	const selectedItems = () =>
		page().items.filter((item) => selected().includes(item.mediaId));
	const remaining = () =>
		selectedItems().reduce(
			(sum, item) =>
				sum + item.boxes.filter((box) => box.state === "candidate").length,
			0,
		);
	function approve() {
		const targets = selectedItems();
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
	function finish(candidates: ApproveRegions["candidates"]) {
		void perform(async () => {
			const current = page().items[index()];
			if (!current?.sourceRevision) return;
			const nextIndex = index();
			const token = generation;
			await approveImage(
				current.mediaId,
				current.sourceId,
				current.sourceRevision,
				candidates,
			);
			if (token !== generation) return;
			// Removing this image shifts its successor into the same slot, even at a page boundary.
			const result = await props.api.listRegionReviews({
				status: "ready",
				page: page().page,
			});
			if (token !== generation) return;
			const next =
				result.page === page().page ? result.items[nextIndex] : undefined;
			try {
				await show("ready", result, next);
			} catch (e) {
				if (token === generation) await show("ready", result);
				throw e;
			}
		});
	}
	return (
		<section class="flex h-full min-h-0 flex-col overflow-y-auto bg-background text-foreground [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:wrap-anywhere">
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
						<div
							ref={(element) => {
								listElement = element;
								requestAnimationFrame(() => {
									if (!element.isConnected) return;
									element.scrollTop = scrollTop;
									const current = element.querySelector<HTMLButtonElement>(
										'[aria-current="true"]',
									);
									current?.focus({ preventScroll: true });
									current?.scrollIntoView({ block: "nearest" });
								});
							}}
							class="min-h-0 flex-1 overflow-y-auto"
							aria-busy={busy() ? "true" : "false"}
						>
							<header class="flex flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2 sm:px-4 sm:py-3">
								<h1 class="mr-auto text-xl font-semibold">
									{t("review.title")}
								</h1>
								<Show
									when={status() !== "reviewed" && page().counts.pending > 0}
								>
									<Button
										size="sm"
										variant={status() === "pending" ? "default" : "outline"}
										disabled={busy() || Boolean(batch())}
										onClick={start}
									>
										{t("review.start", {
											count: String(page().counts.pending),
										})}
									</Button>
								</Show>
								<Show when={batch()}>
									{(job) => (
										<>
											<output class="text-sm">
												{job().total === undefined
													? t("review.running")
													: t("review.queued", { count: String(job().total) })}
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
									{t("review.backToTools")}
								</Button>
								<div class="flex w-full flex-wrap items-center gap-x-4 gap-y-1">
									<output class="text-sm font-medium tabular-nums">
										{progress()}
									</output>
									<Show when={status() !== "reviewed"}>
										<p class="text-xs text-muted-foreground">
											{t("review.scope")}
										</p>
									</Show>
								</div>
							</header>
							<div class="flex flex-wrap items-center gap-1 border-b border-border px-3 py-1 sm:gap-2 sm:px-4 sm:py-2">
								<For each={["ready", "pending", "reviewed"] as const}>
									{(filter) => (
										<Button
											size="sm"
											variant={status() === filter ? "secondary" : "ghost"}
											aria-pressed={status() === filter}
											disabled={busy()}
											onClick={() => void perform(() => load(filter, 1))}
										>
											<span>{t(`review.${filter}`)}</span>
											<span aria-hidden="true" class="tabular-nums">
												{page().counts[filter]}
											</span>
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
										onChange={(value) => updateSelection(page().items, value)}
										class="flex min-h-11 items-center gap-2 text-sm sm:min-h-9"
									>
										<CheckboxControl />
										<CheckboxLabel>
											{t("searchScreen.selectAllLoadedItems")}
										</CheckboxLabel>
									</Checkbox>
								</Show>
								<Show when={page().items.length > 0}>
									<div class="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
										<span class="text-xs tabular-nums text-muted-foreground">
											{t("review.page", {
												page: String(page().page),
												pages: String(
													Math.max(1, Math.ceil(total() / page().pageSize)),
												),
											})}
										</span>
										<Button
											variant="outline"
											size="sm"
											disabled={busy() || page().page === 1}
											onClick={() =>
												void perform(() => load(status(), page().page - 1))
											}
										>
											{t("actions.previous")}
										</Button>
										<Button
											variant="outline"
											size="sm"
											disabled={busy() || !page().hasMore}
											onClick={() =>
												void perform(() => load(status(), page().page + 1))
											}
										>
											{t("actions.next")}
										</Button>
									</div>
								</Show>
							</div>
							<div class="p-3 sm:p-4">
								<Show
									when={page().items.length}
									fallback={
										<div class="flex flex-col items-center gap-3 py-3 text-center sm:py-8">
											<output class="text-sm text-muted-foreground">
												{busy() ? t("status.loading") : t("review.empty")}
											</output>
											<Show when={!busy() && nextStatus()}>
												{(target) => (
													<Button
														variant="outline"
														size="sm"
														onClick={() =>
															void perform(() => load(target(), 1))
														}
													>
														{t("review.openStatus", {
															status: t(`review.${target()}`),
														})}
													</Button>
												)}
											</Show>
										</div>
									}
								>
									<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4 2xl:grid-cols-5">
										<For each={page().items}>
											{(item) => (
												<div class="min-w-0" data-review-card={item.mediaId}>
													<ReviewImage
														item={item}
														current={item.mediaId === lastImage()}
														busy={busy()}
														edit={() => edit(item)}
													/>
													<div class="mt-1 flex flex-wrap items-center gap-x-2 text-sm">
														<Show
															when={status() === "ready"}
															fallback={<ReviewFileName name={item.fileName} />}
														>
															<Checkbox
																class="flex min-h-11 min-w-0 flex-1 basis-20 items-center gap-2 sm:min-h-9"
																disabled={busy()}
																checked={selected().includes(item.mediaId)}
																onChange={(value) =>
																	updateSelection([item], value)
																}
															>
																<CheckboxControl />
																<CheckboxLabel class="min-w-0">
																	<ReviewFileName name={item.fileName} />
																</CheckboxLabel>
															</Checkbox>
														</Show>
														<Show
															when={
																item.sourceRevision || item.boxes.length > 0
															}
														>
															<span class="ml-auto text-xs text-muted-foreground">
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
						</div>
						<Show when={status() === "ready" && selected().length}>
							<footer class="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-border bg-card p-2 text-sm">
								<output class="text-center text-xs tabular-nums">
									{t("review.selection", {
										count: String(selected().length),
										candidates: String(remaining()),
									})}
								</output>
								<div class="flex max-w-full flex-wrap items-center justify-center gap-2">
									<Button
										size="sm"
										variant="outline"
										disabled={busy()}
										onClick={() => updateSelection(page().items, false)}
									>
										{t("actions.clearSelection")}
									</Button>
									<Button size="sm" disabled={busy()} onClick={approve}>
										{remaining()
											? t("review.approveCandidates")
											: t("review.approve")}
									</Button>
								</div>
							</footer>
						</Show>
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
							approve={status() === "ready" ? finish : undefined}
							busy={busy()}
							status={status()}
							position={offset() + index() + 1}
							total={total()}
							progress={progress()}
							previous={offset() + index() > 0 ? () => move(-1) : undefined}
							back={() => void perform(() => load())}
							next={hasNext() ? () => move(1) : undefined}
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
	status: Status;
	position: number;
	progress: string;
	total: number;
	previous?: () => void;
	back: () => void;
	next?: () => void;
}) {
	const workspace = useRegionWorkspace();
	if (!workspace) return null;
	const dirty = () => workspace.boxDirty() || workspace.dirty();
	useBlocker({ shouldBlockFn: dirty, enableBeforeUnload: dirty });
	const [editing, setEditing] = createSignal(false);
	const disabled = () =>
		props.busy ||
		editing() ||
		dirty() ||
		workspace.busy() ||
		workspace.mutating();
	const candidates = () =>
		workspace
			.rows()
			.filter((row) => row.state === "candidate" && !row.stale)
			.map(({ id, revision }) => ({ id, revision }));
	const partial = () =>
		workspace.selection.checked().length > 0 &&
		candidates().some((row) => !workspace.selection.selectedMap[row.id]);
	const canFinish = () =>
		Boolean(props.approve) && !partial() && !disabled() && !workspace.error();
	const finish = () => {
		if (canFinish()) props.approve?.(candidates());
	};
	const shortcuts = useShortcutPreferences();
	const enabled = () =>
		!disabled() && !shortcuts.isSuspended() && !shortcuts.isRecording();
	createHotkey(
		"ArrowLeft",
		() => props.previous?.(),
		() => ({
			enabled: enabled() && Boolean(props.previous),
			ignoreInputs: true,
			requireReset: true,
		}),
	);
	createHotkey(
		"ArrowRight",
		() => props.next?.(),
		() => ({
			enabled: enabled() && Boolean(props.next),
			ignoreInputs: true,
			requireReset: true,
		}),
	);
	createHotkey("Shift+Enter", finish, () => ({
		enabled: enabled() && canFinish(),
		ignoreInputs: true,
		requireReset: true,
	}));
	createHotkey(
		"Escape",
		() => props.back(),
		() => ({ enabled: enabled(), ignoreInputs: true, requireReset: true }),
	);
	return (
		<>
			<header class="flex flex-col gap-2 border-b border-border bg-card px-3 py-2 sm:px-4">
				<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
					<Button
						variant="ghost"
						size="sm"
						aria-keyshortcuts="Escape"
						disabled={disabled()}
						onClick={props.back}
					>
						<ArrowLeft size={16} aria-hidden="true" />
						{t("mediaDetailLayout.backToList")}
					</Button>
					<span class="text-xs text-muted-foreground">
						{t(`review.${props.status}`)}
					</span>
					<span class="text-sm tabular-nums">
						{props.status === "ready"
							? t("review.queuePosition", { current: String(props.position) })
							: t("review.position", {
									current: String(props.position),
									total: String(props.total),
								})}
					</span>
					<h1
						title={workspace.media().fileName}
						class="order-last w-full break-all text-sm font-semibold sm:order-none sm:w-auto sm:min-w-40 sm:flex-1 sm:truncate"
					>
						{workspace.media().fileName}
					</h1>
					<output class="text-xs tabular-nums text-muted-foreground">
						{props.progress}
					</output>
				</div>
				<div class="flex flex-wrap items-center gap-2">
					<Button
						size="sm"
						variant="outline"
						aria-keyshortcuts="ArrowLeft"
						disabled={disabled() || !props.previous}
						onClick={() => props.previous?.()}
					>
						{t("pixivArtworkDetail.previousImage")}
					</Button>
					<Button
						size="sm"
						variant="outline"
						aria-keyshortcuts="ArrowRight"
						disabled={disabled() || !props.next}
						onClick={() => props.next?.()}
					>
						{props.approve
							? t("uploadMediaModal.skip")
							: t("pixivArtworkDetail.nextImage")}
					</Button>
					<Show when={props.approve}>
						<Button
							size="sm"
							variant={partial() ? "outline" : "default"}
							aria-keyshortcuts="Shift+Enter"
							disabled={!canFinish()}
							onClick={finish}
						>
							{candidates().length
								? props.next
									? t("review.approveNext", {
											count: String(candidates().length),
										})
									: t("review.approveBack", {
											count: String(candidates().length),
										})
								: props.next
									? t("review.finishNext")
									: t("review.finishBack")}
						</Button>
					</Show>
					<span class="ml-auto hidden text-xs text-muted-foreground lg:inline">
						{props.approve && !partial()
							? t("review.keysApprove")
							: t("review.keys")}
					</span>
				</div>
				<Show when={props.status !== "reviewed"}>
					<p class="text-xs text-muted-foreground">
						{props.status === "pending"
							? t("review.pendingHint")
							: partial()
								? t("review.partialHint")
								: t("review.readyHint")}
					</p>
				</Show>
			</header>
			<div class="shrink-0 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
				<RegionWorkspace review={{ onBoxEditing: setEditing }} />
			</div>
		</>
	);
}

function ReviewFileName(props: { name: string }) {
	const parts = createMemo(() => {
		const dot = props.name.lastIndexOf(".");
		const stem = dot > 0 ? props.name.slice(0, dot) : props.name;
		const suffix = Array.from(stem).slice(-4).join("");
		return {
			prefix: stem.slice(0, stem.length - suffix.length),
			suffix,
			extension: props.name.slice(stem.length),
		};
	});
	return (
		<span
			class="flex min-w-0 max-w-full items-baseline whitespace-nowrap"
			title={props.name}
		>
			<span class="sr-only">{props.name}</span>
			<span aria-hidden="true" class="truncate">
				{parts().prefix}
			</span>
			<span
				aria-hidden="true"
				class="max-w-full truncate shrink-0"
				data-review-suffix
			>
				{parts().suffix}
			</span>
			<span
				aria-hidden="true"
				class="hidden max-w-12 shrink-0 truncate sm:inline"
			>
				{parts().extension}
			</span>
		</span>
	);
}
function ReviewImage(props: {
	item: RegionReviewItem;
	current: boolean;
	busy: boolean;
	edit: () => void;
}) {
	const runtime = useMediaRuntime();
	const [ratio, setRatio] = createSignal(1);
	return (
		<button
			type="button"
			aria-current={props.current ? "true" : undefined}
			class="@container-size aria-current:ring-2 aria-current:ring-primary aria-current:ring-offset-2 flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg focus-visible:ring-2 focus-visible:ring-ring"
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
