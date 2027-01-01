import ZoomIn from "@lucide/solid/icons/zoom-in";
import type { MediaRegion } from "@solid-imager/core/tagging";
import { t } from "@solid-imager/i18n";
import { skipToken, useQuery } from "@tanstack/solid-query";
import { readQueryData } from "../shared/query-state";
import { useNavigate } from "@tanstack/solid-router";
import {
	createEffect,
	createMemo,
	createProjection,
	createSignal,
	createUniqueId,
	For,
	Show,
} from "solid-js";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "../primitives/alert-dialog";
import { Button, buttonVariants } from "../primitives/button";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../primitives/checkbox";
import { activateRegionSimilaritySearch } from "../stores/search-store";
import { ImageLightboxDialog } from "./media-viewer";
import { boxStyle, RegionBoxEditor } from "./region-box-editor";
import { useRegionWorkspace } from "./region-workspace-context";

function snapshotRegion(row: MediaRegion): MediaRegion {
	return {
		...row,
		box: { ...row.box },
		links: row.links.map((link) => ({ ...link })),
	};
}

export function RegionWorkspace(props: {
	review?: { onBoxEditing: (editing: boolean) => void };
}) {
	const workspace = useRegionWorkspace();
	if (!workspace) return null;
	const navigate = useNavigate();
	const similarityHintId = createUniqueId();
	const similarity = useQuery(() => {
		const active = workspace.activeRegion();
		const id = active?.id;
		const mediaId = active?.mediaId;
		return {
			queryKey: ["region-similarity-status", mediaId, id, active?.revision],
			enabled:
				Boolean(active) &&
				workspace.activeTab() === "regions" &&
				!workspace.busy(),
			staleTime: 0,
			queryFn:
				id && mediaId
					? () =>
							workspace.runtime.client.ai.regionSimilarityStatus({
								id,
								mediaId,
							})
					: skipToken,
			refetchInterval: (query) =>
				query.state.status === "success" &&
				query.state.data?.status === "pending"
					? 1500
					: false,
			retry: false,
		};
	});
	const similarityModel = () => {
		if (
			workspace.dirty() ||
			workspace.busy() ||
			similarity.isError ||
			similarity.isFetching
		)
			return undefined;
		const data = readQueryData(similarity);
		return data?.status === "ready" ? data.model : undefined;
	};
	const similarityHint = () => {
		if (similarity.isError) return t("regions.similarityCheckFailed");
		const data = readQueryData(similarity);
		if (data?.status === "ready" && similarity.isFetching)
			return t("regions.similarityChecking");
		switch (data?.status) {
			case "pending":
				return t("regions.similarityPending");
			case "missing":
				return t("regions.similarityMissing");
			case "failed":
				return t("regions.similarityFailed");
			case "ready":
				return data.model === "ccip"
					? t("regions.similarityReadyCcip")
					: t("regions.similarityReadyGemma");
			default:
				return t("regions.similarityChecking");
		}
	};

	const { selectedMap, setSelectedMap, selectable, checked } =
		workspace.selection;
	const [editing, setEditing] = createSignal<MediaRegion | "new" | null>(null);
	createEffect(
		() => Boolean(editing()),
		(value) => {
			props.review?.onBoxEditing(value);
		},
	);
	const [lightboxOpen, setLightboxOpen] = createSignal(false);
	const [lightboxTarget, setLightboxTarget] = createSignal<{
		src: string;
		fileName: string;
		width: number;
		height: number;
		trigger?: HTMLElement;
	} | null>(null);

	const { settings, update } = workspace.preferences;
	const transparent = createMemo(() => settings().transparent);
	const showExcluded = createMemo(() => settings().showExcluded);
	const visible = workspace.visibleRows;
	const preview = workspace.previews;
	const activeSelection = createProjection<Record<string, true>>((draft) => {
		const id = workspace.activeId();
		for (const key of Object.keys(draft)) delete draft[key];
		if (id) draft[id] = true;
	}, {});
	const isActive = (id: string) => activeSelection[id] === true;

	const imageUrl = () =>
		workspace.runtime.contentUrl(
			workspace.media().mediaSourceId,
			workspace.media().id,
			workspace.media().modifiedAt,
		);

	const clearSelected = () => {
		setSelectedMap((draft) => {
			for (const key of Object.keys(draft)) {
				delete draft[key];
			}
		});
	};

	const allSelected = createMemo(
		() => checked().length > 0 && checked().length === selectable().length,
	);

	createEffect(
		() => workspace.media().id,
		() => {
			clearSelected();
			setEditing(null);
			workspace.setBoxDirty(false);
			setLightboxOpen(false);
			setLightboxTarget(null);
		},
	);

	function openCropLightbox(
		crop: {
			format?: string;
			imageBase64: string;
			width: number;
			height: number;
		},
		label: string,
		trigger?: HTMLElement,
	) {
		setLightboxTarget({
			src: `data:image/${crop.format ?? "png"};base64,${crop.imageBase64}`,
			fileName: label,
			width: crop.width,
			height: crop.height,
			trigger,
		});
		setLightboxOpen(true);
	}

	function cropLabel(row: MediaRegion, index: number) {
		return row.label || t("regions.region", { number: String(index + 1) });
	}

	function toggle(id: string) {
		setSelectedMap((draft) => {
			if (draft[id]) delete draft[id];
			else draft[id] = true;
		});
	}

	const activeRowIndex = createMemo(() => {
		const id = workspace.activeId();
		return id ? visible().findIndex((row) => row.id === id) : -1;
	});

	const activeCrop = createMemo(() => {
		const row = workspace.activeRegion();
		return row ? preview(row.id) : undefined;
	});

	return (
		<div class="flex min-h-0 flex-col bg-background lg:h-full">
			<fieldset
				disabled={workspace.busy()}
				class="flex min-h-0 min-w-0 flex-1 flex-col"
			>
				<div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2">
					<div class="flex flex-wrap items-center gap-2">
						<Button
							size="sm"
							disabled={Boolean(editing())}
							onClick={() => void workspace.detect()}
						>
							{t("regions.detect")}
						</Button>
						<Button
							size="sm"
							variant="outline"
							disabled={Boolean(editing())}
							onClick={() => setEditing("new")}
						>
							{t("regions.manual")}
						</Button>
						<Checkbox
							class="flex min-h-11 items-center gap-2 text-sm sm:min-h-9"
							checked={showExcluded()}
							onChange={(value) => {
								update("showExcluded", value);
								clearSelected();
							}}
						>
							<CheckboxControl />
							<CheckboxLabel>{t("regions.showExcluded")}</CheckboxLabel>
						</Checkbox>
					</div>
				</div>

				<Show
					when={editing()}
					keyed
					fallback={
						<div class="grid min-h-0 min-w-0 flex-1 grid-cols-1 lg:grid-cols-2 lg:overflow-hidden">
							<div class="flex min-h-0 min-w-0 flex-col gap-4 p-4 lg:overflow-y-auto lg:overscroll-contain lg:border-r lg:border-border scrollbar-stable">
								<div class="grid place-items-center rounded-lg border border-border bg-surface-subtle p-2">
									<div class="relative h-fit w-fit max-w-full select-none">
										<img
											draggable="false"
											class="region-image block w-auto max-w-full rounded object-contain"
											src={imageUrl()}
											alt={workspace.media().fileName}
										/>
										<For each={visible()}>
											{(row, index) => {
												const active = () => isActive(row.id);
												const isChecked = () => Boolean(selectedMap[row.id]);
												return (
													<Show when={!row.stale}>
														<button
															type="button"
															style={{ "--region-box": boxStyle(row.box) }}
															aria-label={
																row.label
																	? t("regions.namedOutline", {
																			region: t("regions.region", {
																				number: String(index() + 1),
																			}),
																			name: row.label,
																		})
																	: t("regions.region", {
																			number: String(index() + 1),
																		})
															}
															aria-pressed={
																active() || isChecked() ? "true" : "false"
															}
															class={
																active()
																	? "region-box absolute border-2 border-primary bg-primary/20 ring-1 ring-foreground/60"
																	: isChecked()
																		? "region-box absolute border-2 border-primary/80 bg-primary/10 ring-1 ring-foreground/50"
																		: "region-box absolute border-2 border-background ring-1 ring-foreground/60 hover:bg-primary/10"
															}
															onClick={() => {
																if (row.state === "registered") {
																	workspace.selectRegion(row);
																} else {
																	toggle(row.id);
																}
															}}
														>
															<span
																class={
																	active() || isChecked()
																		? "absolute top-0 left-0 rounded-sm bg-primary px-1 text-xs font-semibold text-primary-foreground"
																		: "absolute top-0 left-0 rounded-sm bg-background px-1 text-xs font-semibold text-foreground"
																}
															>
																{index() + 1}
															</span>
														</button>
													</Show>
												);
											}}
										</For>
									</div>
								</div>

								<Show when={workspace.activeRegion()}>
									{(activeRow) => (
										<section class="space-y-3 rounded-lg border border-border bg-card p-3">
											<div class="flex flex-wrap items-center justify-between gap-2">
												<div class="flex min-w-0 items-center gap-2">
													<h3 class="font-semibold text-sm">
														{t("regions.preview")}
													</h3>
													<span class="truncate rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-primary">
														{activeRowIndex() + 1} ·{" "}
														{activeRow().label ||
															activeRow().links.find(
																(item) => item.kind === "character",
															)?.name ||
															t("regions.registered")}
													</span>
												</div>
												<div class="flex flex-wrap items-center gap-1.5">
													<Button
														size="sm"
														variant="outline"
														aria-describedby={similarityHintId}
														disabled={!similarityModel()}
														onClick={() => {
															const model = similarityModel();
															if (!model) return;
															const active = activeRow();
															activateRegionSimilaritySearch(
																{ id: active.id, mediaId: active.mediaId },
																model,
															);
															void navigate({ to: "/search" });
														}}
													>
														{t("regions.similar")}
													</Button>
													<Button
														size="sm"
														variant="outline"
														onClick={() =>
															setEditing(snapshotRegion(activeRow()))
														}
													>
														{t("actions.edit")}
													</Button>
												</div>
											</div>
											<div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
												<output id={similarityHintId} aria-live="polite">
													{similarityHint()}
												</output>
												<Show when={similarity.isError}>
													<Button
														size="sm"
														variant="outline"
														disabled={similarity.isFetching}
														onClick={() => void similarity.refetch()}
													>
														{t("actions.retry")}
													</Button>
												</Show>
											</div>
											<Show
												when={activeCrop()}
												fallback={
													<div class="flex min-h-36 items-center justify-center rounded-md bg-muted text-sm text-muted-foreground">
														{activeCrop() === null ? (
															<div class="flex items-center gap-2">
																<span>{t("regions.previewFailed")}</span>
																<Button
																	size="sm"
																	variant="outline"
																	onClick={() => preview.retry(activeRow().id)}
																>
																	{t("actions.retry")}
																</Button>
															</div>
														) : (
															t("regions.working")
														)}
													</div>
												}
												keyed
											>
												{(crop) => {
													const label = () =>
														cropLabel(activeRow(), activeRowIndex());
													return (
														<div class="space-y-2">
															<button
																type="button"
																aria-label={t(
																	"mediaViewer.openValueImageViewer",
																	{ value0: label() },
																)}
																class="block w-full cursor-zoom-in rounded-md border border-border bg-checkerboard focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
																onClick={(event) =>
																	openCropLightbox(
																		crop,
																		label(),
																		event.currentTarget,
																	)
																}
															>
																<img
																	class="pointer-events-none max-h-72 w-full select-none rounded-md object-contain"
																	draggable="false"
																	src={`data:image/${crop.format};base64,${crop.imageBase64}`}
																	alt={activeRow().label}
																/>
															</button>
															<div class="flex flex-wrap items-center gap-2">
																<a
																	class={buttonVariants({
																		variant: "outline",
																		size: "sm",
																	})}
																	href={`data:image/${crop.format};base64,${crop.imageBase64}`}
																	download={`${workspace.media().fileName}-${activeRowIndex() + 1}.${crop.format}`}
																>
																	{t("characterCropModal.downloadCrop")}
																</a>
																<Button
																	size="sm"
																	variant="secondary"
																	onClick={() =>
																		void workspace.materialize(
																			activeRow(),
																			transparent(),
																		)
																	}
																>
																	{t("regions.materialize")}
																</Button>
															</div>
														</div>
													);
												}}
											</Show>
										</section>
									)}
								</Show>
							</div>

							<div class="flex min-h-0 min-w-0 flex-col border-t border-border bg-surface-subtle lg:border-t-0">
								<section
									aria-label={t("regions.previews")}
									class="min-h-0 flex-1 space-y-2 p-3 lg:overflow-y-auto lg:overscroll-contain scrollbar-stable"
								>
									<For
										each={visible()}
										fallback={
											<p class="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
												{t("regions.empty")}
											</p>
										}
									>
										{(row, index) => {
											const active = () => isActive(row.id);
											return (
												<article
													class={[
														"relative isolate flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-2.5 has-[[data-checked]]:bg-accent [&_button]:z-20 [&_a]:z-20",
														active() ? "border-primary" : "border-border",
													]}
												>
													<div class="flex flex-wrap items-center justify-between gap-2">
														<Checkbox
															stretchToParent
															checked={Boolean(selectedMap[row.id])}
															disabled={row.stale}
															onChange={() => toggle(row.id)}
															class="flex min-h-11 min-w-0 flex-1 items-center gap-2 sm:min-h-9"
														>
															<CheckboxControl />
															<CheckboxLabel class="flex min-w-0 flex-wrap items-center gap-1.5">
																<span class="truncate">
																	{t("regions.region", {
																		number: String(index() + 1),
																	})}
																	{row.label ? ` ${row.label}` : ""}
																</span>
																<span class="whitespace-nowrap rounded-md bg-muted px-1.5 py-0.5 text-xs">
																	{t(`regions.${row.state}`)}
																</span>
																<Show when={row.score !== null}>
																	<span class="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
																		{Math.round((row.score ?? 0) * 100)}%
																	</span>
																</Show>
															</CheckboxLabel>
														</Checkbox>
														<Show
															when={!row.stale}
															fallback={
																<div class="flex items-center gap-2">
																	<span class="text-xs text-muted-foreground">
																		{t("regions.stale")}
																	</span>
																	<AlertDialog>
																		<AlertDialogTrigger
																			as={Button}
																			size="sm"
																			variant="outline"
																		>
																			{t("actions.delete")}
																		</AlertDialogTrigger>
																		<AlertDialogContent>
																			<AlertDialogHeader>
																				<AlertDialogTitle>
																					{t("dialogs.deleteThisItem")}
																				</AlertDialogTitle>
																				<AlertDialogDescription>
																					{t("regions.deleteStale")}
																				</AlertDialogDescription>
																			</AlertDialogHeader>
																			<AlertDialogFooter>
																				<AlertDialogCancel>
																					{t("actions.cancel")}
																				</AlertDialogCancel>
																				<AlertDialogAction
																					variant="destructive"
																					onClick={() =>
																						void workspace.deleteRegion(row)
																					}
																				>
																					{t("actions.delete")}
																				</AlertDialogAction>
																			</AlertDialogFooter>
																		</AlertDialogContent>
																	</AlertDialog>
																</div>
															}
														>
															<div class="flex flex-wrap items-center gap-1">
																<Show when={row.state === "registered"}>
																	<Button
																		size="sm"
																		variant={active() ? "secondary" : "ghost"}
																		class="max-w-48 truncate"
																		aria-pressed={active()}
																		onClick={() => workspace.selectRegion(row)}
																	>
																		{`${index() + 1} · ${
																			row.label ||
																			row.links.find(
																				(item) => item.kind === "character",
																			)?.name ||
																			t("regions.registered")
																		}`}
																	</Button>
																</Show>
																<Button
																	size="sm"
																	variant="outline"
																	onClick={() =>
																		setEditing(snapshotRegion(row))
																	}
																>
																	{t("actions.edit")}
																</Button>
															</div>
														</Show>
													</div>

													<Show when={!row.stale}>
														<div class="flex flex-wrap items-center gap-2">
															<Show
																when={preview(row.id)}
																fallback={
																	<p class="w-full text-xs text-muted-foreground">
																		{preview(row.id) === null ? (
																			<>
																				{t("regions.previewFailed")}{" "}
																				<Button
																					variant="outline"
																					size="sm"
																					class="relative"
																					onClick={() => preview.retry(row.id)}
																				>
																					{t("actions.retry")}
																				</Button>
																			</>
																		) : (
																			t("regions.working")
																		)}
																	</p>
																}
																keyed
															>
																{(crop) => {
																	const label = () => cropLabel(row, index());
																	return (
																		<div class="flex min-w-0 flex-1 flex-wrap items-center gap-3">
																			<div class="relative size-20 shrink-0 rounded border border-border bg-checkerboard">
																				<img
																					class="pointer-events-none h-full w-full select-none rounded object-contain"
																					draggable="false"
																					src={`data:image/${crop.format};base64,${crop.imageBase64}`}
																					alt={row.label}
																				/>
																				<button
																					type="button"
																					aria-label={t(
																						"mediaViewer.openValueImageViewer",
																						{ value0: label() },
																					)}
																					class="absolute bottom-0 right-0 grid size-7 cursor-zoom-in place-items-center rounded border border-border bg-card text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
																					onClick={(event) =>
																						openCropLightbox(
																							crop,
																							label(),
																							event.currentTarget,
																						)
																					}
																				>
																					<ZoomIn
																						class="size-4"
																						aria-hidden="true"
																					/>
																				</button>
																			</div>
																			<div class="flex flex-wrap items-center gap-2">
																				<a
																					class={buttonVariants({
																						variant: "outline",
																						size: "sm",
																					})}
																					href={`data:image/${crop.format};base64,${crop.imageBase64}`}
																					download={`${workspace.media().fileName}-${index() + 1}.${crop.format}`}
																				>
																					{t("characterCropModal.downloadCrop")}
																				</a>
																				<Button
																					size="sm"
																					variant="secondary"
																					onClick={() =>
																						void workspace.materialize(
																							row,
																							transparent(),
																						)
																					}
																				>
																					{t("regions.materialize")}
																				</Button>
																			</div>
																		</div>
																	);
																}}
															</Show>
															<Show when={row.state === "excluded"}>
																<Button
																	size="sm"
																	variant="outline"
																	onClick={() =>
																		void workspace.restoreCandidate(row)
																	}
																>
																	{t("regions.restore")}
																</Button>
															</Show>
														</div>
													</Show>
												</article>
											);
										}}
									</For>
								</section>

								<div class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border bg-card px-3 py-2.5 text-sm">
									<div class="mr-auto flex flex-wrap items-center gap-2">
										<Button
											size="sm"
											variant="ghost"
											disabled={!selectable().length}
											onClick={() => {
												if (allSelected()) {
													clearSelected();
													return;
												}
												const next = selectable().map((row) => row.id);
												setSelectedMap((draft) => {
													for (const id of next) draft[id] = true;
												});
											}}
										>
											{allSelected()
												? t("searchToolbar.clearAll")
												: t("importReviewModal.selectAll")}
										</Button>
										<span class="text-sm">
											{t("regions.selected", {
												count: String(checked().length),
											})}
										</span>
									</div>
									<fieldset class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
										<legend class="sr-only">
											{t("regions.extractOnSave")}
										</legend>
										<Checkbox
											class="flex min-h-11 items-center gap-2 text-sm sm:min-h-9"
											checked={transparent()}
											onChange={(value) => update("transparent", value)}
										>
											<CheckboxControl />
											<CheckboxLabel>{t("regions.transparent")}</CheckboxLabel>
										</Checkbox>
										<For each={["ccip", "gemma2", "pixai"] as const}>
											{(model) => (
												<Checkbox
													class="flex min-h-11 items-center gap-2 text-sm sm:min-h-9"
													checked={settings()[model]}
													onChange={(value) => update(model, value)}
												>
													<CheckboxControl />
													<CheckboxLabel>{t(`regions.${model}`)}</CheckboxLabel>
												</Checkbox>
											)}
										</For>
									</fieldset>
									<div class="flex flex-wrap items-center gap-2">
										<Button
											size="sm"
											class="max-w-full whitespace-normal py-1"
											disabled={!checked().length}
											onClick={() => {
												const targets = checked();
												void workspace.batchRegister(targets).then((ok) => {
													if (ok) clearSelected();
												});
											}}
										>
											{props.review && checked().length
												? t("review.saveSelection", {
														count: String(checked().length),
													})
												: t("regions.register")}
										</Button>
										<Button
											size="sm"
											class="max-w-full whitespace-normal py-1"
											disabled={!checked().length}
											variant="outline"
											onClick={() => {
												const targets = checked();
												void workspace.batchExclude(targets, (id) =>
													setSelectedMap((draft) => {
														delete draft[id];
													}),
												);
											}}
										>
											{t("regions.exclude")}
										</Button>
									</div>
								</div>
							</div>
						</div>
					}
				>
					{(row) => (
						<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
							<RegionBoxEditor
								src={imageUrl()}
								initial={
									row === "new"
										? { x: 0.2, y: 0.1, width: 0.6, height: 0.8 }
										: row.box
								}
								onDirty={workspace.setBoxDirty}
								onCancel={() => {
									workspace.setBoxDirty(false);
									setEditing(null);
								}}
								onSave={(box) => {
									const reason = t("regions.manualReason");
									void (
										row === "new"
											? workspace.addBox(box, reason)
											: workspace.editBox(row, box, reason)
									).then((ok) => {
										if (ok) {
											workspace.setBoxDirty(false);
											setEditing(null);
										}
									});
								}}
							/>
						</div>
					)}
				</Show>
			</fieldset>

			<Show when={workspace.busy() || workspace.notice() || workspace.error()}>
				<div class="flex shrink-0 flex-wrap items-center gap-3 border-t border-border bg-card px-4 py-1.5 text-sm">
					<Show when={workspace.busy() || workspace.notice()}>
						<output class="text-muted-foreground">
							{workspace.busy() ? t("regions.working") : workspace.notice()}
						</output>
					</Show>
					<Show when={workspace.error()}>
						<p role="alert" class="text-destructive break-words">
							{workspace.error()}
						</p>
					</Show>
				</div>
			</Show>

			<Show when={lightboxTarget()}>
				{(target) => (
					<ImageLightboxDialog
						open={lightboxOpen()}
						onOpenChange={setLightboxOpen}
						src={target().src}
						fileName={target().fileName}
						width={target().width}
						height={target().height}
						stageClass={transparent() ? "bg-checkerboard" : undefined}
						showRegionOverlay={false}
						returnFocusTo={() => target().trigger}
					/>
				)}
			</Show>
		</div>
	);
}
