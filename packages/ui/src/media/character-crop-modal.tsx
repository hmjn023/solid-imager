import { createRegionPreferences } from "./region-preferences";
import { createRegionPreviews } from "./region-previews";
import { trackRegionTags, watchRegionTags } from "./region-job-events";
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
import { t } from "@solid-imager/i18n";
import type { MediaDetails } from "@solid-imager/core/media";
import type { MediaRegion, RegionRef } from "@solid-imager/core/tagging";
import {
	untrack,
	createEffect,
	createMemo,
	createUniqueId,
	createSignal,
	For,
	onCleanup,
	Show,
} from "solid-js";
import { Button, buttonVariants } from "../primitives/button";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../primitives/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "../primitives/dialog";
import type { MediaRuntimeClient } from "./media-runtime-context";
import { RegionBoxEditor, boxStyle } from "./region-box-editor";

export type CharacterCropModalProps = {
	isOpen: boolean;
	onClose: () => void;
	media: MediaDetails;
	api: MediaRuntimeClient["ai"];
	jobs: MediaRuntimeClient["jobs"];
	imageUrl: string;
};
export function regionRef({ id, mediaId, revision }: MediaRegion): RegionRef {
	return { id, mediaId, revision };
}
export const regionChanged = new EventTarget();
export function CharacterCropModal(props: CharacterCropModalProps) {
	const settingsId = createUniqueId();
	const [rows, setRows] = createSignal<MediaRegion[]>([]);
	const [selected, setSelected] = createSignal<string[]>([]);
	const [editing, setEditing] = createSignal<MediaRegion | "new" | null>(null);
	const { settings, update, load } = createRegionPreferences();
	const transparent = createMemo(() => settings().transparent);
	const showExcluded = createMemo(() => settings().showExcluded);
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal("");
	const [notice, setNotice] = createSignal("");
	let epoch = 0;
	let needsRefresh = false;
	const reload = () => {
		if (busy()) {
			needsRefresh = true;
			return;
		}
		void run((mediaId) => props.api.listRegions({ mediaId }), false, true);
	};
	onCleanup(
		watchRegionTags((mediaId) => {
			if (props.isOpen && props.media.id === mediaId) reload();
		}),
	);
	onCleanup(() => {
		epoch++;
	});
	const visible = () =>
		rows().filter((r) => showExcluded() || r.state !== "excluded");
	const preview = createRegionPreviews(
		() => (props.isOpen ? visible() : []),
		transparent,
		(input) => props.api.renderRegion(input),
	);
	const selectable = () => visible().filter((row) => !row.stale);
	const allSelected = () =>
		checked().length > 0 && checked().length === selectable().length;
	const checked = () =>
		visible().filter((r) => !r.stale && selected().includes(r.id));
	function toggle(id: string) {
		setSelected((ids) =>
			ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
		);
	}
	async function run(
		task: (mediaId: string) => Promise<MediaRegion[] | void>,
		notify = true,
		background = false,
	) {
		const key = ++epoch;
		setBusy(true);
		setError("");
		if (!background) {
			setNotice("");
		}
		try {
			const next = await task(props.media.id);
			if (key !== epoch) return;
			if (next) {
				setRows(next);
				if (!background) setEditing(null);
				if (notify) regionChanged.dispatchEvent(new Event("change"));
			}
		} catch (e) {
			if (key === epoch)
				setError(
					e instanceof Error
						? e.message
						: t("characterCropModal.unknownErrorOccurred"),
				);
		} finally {
			if (key === epoch) {
				setBusy(false);
				if (needsRefresh) {
					needsRefresh = false;
					reload();
				}
			}
		}
	}
	createEffect(
		() => (props.isOpen ? props.media.id : null),
		(id) => {
			epoch++;
			needsRefresh = false;
			setRows([]);
			setEditing(null);
			setSelected([]);

			if (id) load();
			setBusy(false);
			if (id)
				untrack(
					() => void run(() => props.api.listRegions({ mediaId: id }), false),
				);
		},
	);
	function batch(state: "registered" | "excluded") {
		const targets = checked();
		void run(async (mediaId) => {
			const key = epoch;
			if (state === "registered") {
				const { ccip, gemma2, pixai } = settings();
				const jobs = props.jobs;
				const { jobIds } = await props.api.queueRegionTags({
					targets: targets.map(regionRef),
					register: true,
					extraction: { ccip, gemma2, pixai },
				});
				if (jobIds.length) trackRegionTags(mediaId, jobIds, jobs);
				if (key !== epoch) return;
				setNotice(
					ccip || gemma2 || pixai
						? t("regions.queued", { count: String(targets.length) })
						: t("regions.saved"),
				);
			} else {
				for (const row of targets) {
					const updated = await props.api.changeRegion({
						...regionRef(row),
						action: "state",
						state,
					});
					if (key !== epoch) return;
					setRows(updated);
					setSelected((ids) => ids.filter((id) => id !== row.id));
					regionChanged.dispatchEvent(new Event("change"));
				}
			}
			setSelected([]);
			return props.api.listRegions({ mediaId });
		});
	}
	return (
		<Dialog
			open={props.isOpen}
			onOpenChange={(open, details) => {
				if (open) return;
				if (busy()) {
					details.cancel();
					return;
				}
				const settingsPanel = document.getElementById(settingsId);
				if (settingsPanel?.popover && settingsPanel.matches(":popover-open")) {
					details.cancel();
					settingsPanel.hidePopover();
					return;
				}
				props.onClose();
			}}
		>
			<DialogContent
				class="crop-dialog flex h-dialog-screen flex-col gap-2 overflow-y-clip p-0 sm:max-w-7xl"
				closeDisabled={busy()}
			>
				<DialogHeader class="static min-w-0 pl-4 pt-4 sm:pl-6">
					<DialogTitle>
						{t("characterCropModal.detectCropCharactersExperimental")}
					</DialogTitle>
					<DialogDescription class="crop-description">
						{t("characterCropModal.detectPersonsInTheImageUsingDghsImgutilsRs")}
					</DialogDescription>
				</DialogHeader>
				<fieldset
					disabled={busy()}
					class="flex min-h-0 min-w-0 flex-1 flex-col gap-2 px-3 sm:px-5"
				>
					<Show
						when={editing()}
						keyed
						fallback={
							<>
								<div class="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1">
									<div class="flex flex-wrap items-center gap-2">
										<Button
											onClick={() =>
												void run(async (mediaId) => {
													await props.api.detectAndCropCharacters({
														mediaId,
														transparent: false,
													});
													return props.api.listRegions({ mediaId });
												})
											}
										>
											{t("regions.detect")}
										</Button>
										<Button variant="outline" onClick={() => setEditing("new")}>
											{t("regions.manual")}
										</Button>
									</div>
									<div class="flex flex-wrap items-center gap-x-4 gap-y-1">
										<Checkbox
											class="flex min-h-11 items-center gap-2 text-sm"
											checked={transparent()}
											onChange={(v) => {
												update("transparent", v);
											}}
										>
											<CheckboxControl />
											<CheckboxLabel>{t("regions.transparent")}</CheckboxLabel>
										</Checkbox>
										<Checkbox
											class="flex min-h-11 items-center gap-2 text-sm"
											checked={showExcluded()}
											onChange={(v) => {
												update("showExcluded", v);
												setSelected([]);
											}}
										>
											<CheckboxControl />
											<CheckboxLabel>{t("regions.showExcluded")}</CheckboxLabel>
										</Checkbox>
									</div>
								</div>
								<div class="crop-workspace grid min-h-0 min-w-0 flex-1 gap-2 md:grid-cols-2">
									<div class="crop-original grid min-h-0 min-w-0 place-items-center">
										<div class="relative h-fit w-fit max-w-full">
											<img
												class="block max-w-full"
												src={props.imageUrl}
												alt={props.media.fileName}
											/>
											<For each={visible()}>
												{(row, index) => (
													<Show when={!row.stale}>
														<button
															type="button"
															style={{ "--region-box": boxStyle(row.box) }}
															class={
																selected().includes(row.id)
																	? "region-box absolute border-2 border-primary bg-primary/20 ring-1 ring-foreground/60"
																	: "region-box absolute border-2 border-background ring-1 ring-foreground/60"
															}
															aria-pressed={
																selected().includes(row.id) ? "true" : "false"
															}
															onClick={() => toggle(row.id)}
														>
															<span
																class={
																	selected().includes(row.id)
																		? "absolute top-0 left-0 rounded-sm bg-primary px-1 text-sm text-primary-foreground"
																		: "absolute top-0 left-0 rounded-sm bg-background px-1 text-sm"
																}
															>
																{index() + 1}
															</span>
														</button>
													</Show>
												)}
											</For>
										</div>
									</div>
									<section
										aria-label={t("regions.previews")}

										class="relative scrollbar-stable min-h-0 min-w-0 space-y-2 overflow-y-auto overscroll-contain p-1"
									>
										<For
											each={visible()}
											fallback={
												<p class="text-muted-foreground text-sm">
													{t("regions.empty")}
												</p>
											}
										>
											{(row, index) => (
												<article class="grid min-w-0 grid-cols-content-action items-center gap-2 rounded-lg border p-2">
													<Checkbox
														checked={selected().includes(row.id)}
														disabled={row.stale}
														onChange={() => toggle(row.id)}
														class="flex min-h-11 min-w-0 items-center gap-2 break-all"
													>
														<CheckboxControl />
														<CheckboxLabel>
															{t("regions.region", {
																number: String(index() + 1),
															})}{" "}
															{row.label}{" "}
															<span class="rounded-md bg-muted px-1 text-xs">
																{t(`regions.${row.state}`)}
															</span>{" "}
															{row.score !== null
																? Math.round(row.score * 100) + "%"
																: ""}
														</CheckboxLabel>
													</Checkbox>
													<Show
														when={!row.stale}
														fallback={
															<>
																<p>{t("regions.stale")}</p>
																<AlertDialog>
																	<AlertDialogTrigger
																		as={Button}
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
																					void run(() =>
																						props.api.changeRegion({
																							...regionRef(row),
																							action: "delete",
																						}),
																					)
																				}
																			>
																				{t("actions.delete")}
																			</AlertDialogAction>
																		</AlertDialogFooter>
																	</AlertDialogContent>
																</AlertDialog>
															</>
														}
													>
														<Button
															size="sm"
															variant="outline"
															onClick={() => {
																setEditing(row);
															}}
														>
															{t("actions.edit")}
														</Button>

														<div class="col-span-2 flex flex-wrap items-center gap-2">
															<Show
																when={preview(row.id)}
																fallback={
																	<p class="w-full text-sm text-muted-foreground">
																		{preview(row.id) === null ? (
																			<>
																				{t("regions.previewFailed")}{" "}
																				<Button
																					variant="outline"
																					size="sm"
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
																{(crop) => (
																	<>
																		<img
																			class="max-h-64 w-full object-contain bg-checkerboard"
																			src={`data:image/${crop.format};base64,${crop.imageBase64}`}
																			alt={row.label}
																		/>
																		<a
																			class={buttonVariants({
																				variant: "outline",
																				size: "sm",
																			})}
																			href={`data:image/${crop.format};base64,${crop.imageBase64}`}
																			download={`${props.media.fileName}-${index() + 1}.${crop.format}`}
																		>
																			{t("characterCropModal.downloadCrop")}
																		</a>
																		<Button
																			size="sm"
																			variant="secondary"
																			onClick={() =>
																				void run(async () => {
																					await props.api.materializeRegion({
																						...regionRef(row),
																						transparent: transparent(),
																					});
																					setNotice(t("regions.created"));
																				})
																			}
																		>
																			{t("regions.materialize")}
																		</Button>
																	</>
																)}
															</Show>
															<Show when={row.state === "excluded"}>
																<Button
																	variant="outline"
																	onClick={() =>
																		void run(() =>
																			props.api.changeRegion({
																				...regionRef(row),
																				action: "state",
																				state: "candidate",
																			}),
																		)
																	}
																>
																	{t("regions.restore")}
																</Button>
															</Show>
														</div>
													</Show>
												</article>
											)}
										</For>
									</section>
								</div>
								<div class="flex shrink-0 flex-wrap items-center gap-2 border-t bg-background pt-2 text-sm">
									<Button
										size="sm"
										variant="ghost"
										disabled={!selectable().length}
										onClick={() =>
											setSelected(
												allSelected() ? [] : selectable().map((row) => row.id),
											)
										}
									>
										{allSelected()
											? t("searchToolbar.clearAll")
											: t("importReviewModal.selectAll")}
									</Button>
									<span class="mr-auto text-sm">
										{t("regions.selected", {
											count: String(checked().length),
										})}
									</span>
									<Button
										type="button"
										size="sm"
										variant="outline"
										popovertarget={settingsId}
									>
										{t("regions.settings")}
									</Button>
									<div
										id={settingsId}
										popover="auto"
										class="m-auto max-w-full rounded-lg border bg-popover p-4 text-popover-foreground shadow-lg"
									>
										<fieldset class="min-w-0 shrink-0 rounded-lg border px-2">
											<legend class="px-1 text-sm font-medium">
												{t("regions.extractOnSave")}
											</legend>
											<div class="flex flex-wrap gap-x-3 gap-y-1">
												<For each={["ccip", "gemma2", "pixai"] as const}>
													{(model) => (
														<Checkbox
															class="flex min-h-11 items-center gap-2 text-sm"
															checked={settings()[model]}
															onChange={(value) => update(model, value)}
														>
															<CheckboxControl />
															<CheckboxLabel>
																{t(`regions.${model}`)}
															</CheckboxLabel>
														</Checkbox>
													)}
												</For>
											</div>
										</fieldset>
									</div>
									<Button
										disabled={!checked().length}
										onClick={() => batch("registered")}
									>
										{t("regions.register")}
									</Button>
									<Button
										disabled={!checked().length}
										variant="outline"
										onClick={() => batch("excluded")}
									>
										{t("regions.exclude")}
									</Button>
								</div>
							</>
						}
					>
						{(row) => (
							<div class="min-h-0 overflow-y-auto overscroll-contain p-1">
								<RegionBoxEditor
									src={props.imageUrl}
									initial={
										row === "new"
											? { x: 0.2, y: 0.1, width: 0.6, height: 0.8 }
											: row.box
									}
									onCancel={() => setEditing(null)}
									onSave={(box) =>
										void run((mediaId) => {
											const reason = t("regions.manualReason");
											return props.api.changeRegion(
												row === "new"
													? { action: "add", mediaId, box, reason }
													: {
															action: "edit",
															...regionRef(
																rows().find(
																	(item) =>
																		item.id === row.id &&
																		item.manualReason === row.manualReason &&
																		JSON.stringify(item.box) ===
																			JSON.stringify(row.box),
																) ?? row,
															),
															box,
															reason,
														},
											);
										})
									}
								/>
							</div>
						)}
					</Show>
				</fieldset>
				<output class="shrink-0 px-4 text-muted-foreground text-sm">
					{busy() ? t("regions.working") : notice()}
				</output>
				<Show when={error()}>
					<p
						role="alert"
						class="shrink-0 px-4 text-destructive text-sm break-words"
					>
						{error()}
					</p>
				</Show>
			</DialogContent>
		</Dialog>
	);
}
