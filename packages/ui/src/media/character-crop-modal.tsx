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
import { Input } from "../primitives/input";
import { t } from "@solid-imager/i18n";
import type { MediaDetails } from "@solid-imager/core/media";
import type {
	MediaRegion,
	RegionRef,
	DetectAndCropResponse,
} from "@solid-imager/core/tagging";
import {
	untrack,
	createEffect,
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
	const [rows, setRows] = createSignal<MediaRegion[]>([]);
	const [selected, setSelected] = createSignal<string[]>([]);
	const [editing, setEditing] = createSignal<MediaRegion | "new" | null>(null);
	const [showExcluded, setShowExcluded] = createSignal(false);
	const [transparent, setTransparent] = createSignal(false);
	const [preview, setPreview] = createSignal<
		DetectAndCropResponse["detections"][number] | null
	>(null);
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal("");
	const [notice, setNotice] = createSignal("");
	const [fileMode, setFileMode] = createSignal(false);
	const [file, setFile] = createSignal<File | null>(null);
	const [samples, setSamples] = createSignal<DetectAndCropResponse | null>(
		null,
	);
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
			setPreview(null);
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
			setFileMode(false);
			setFile(null);
			setSamples(null);
			setEditing(null);
			setSelected([]);
			setPreview(null);
			setShowExcluded(false);
			setBusy(false);
			if (id)
				untrack(
					() => void run(() => props.api.listRegions({ mediaId: id }), false),
				);
		},
	);
	function batch(state: MediaRegion["state"] | "tag") {
		const targets = checked();
		void run(async (mediaId) => {
			const key = epoch;
			if (state === "tag") {
				const jobs = props.jobs;
				const { jobIds } = await props.api.queueRegionTags({
					targets: targets
						.filter((row) => row.state === "registered")
						.map(regionRef),
				});
				trackRegionTags(mediaId, jobIds, jobs);
				if (key !== epoch) return;
				setNotice(t("regions.queued", { count: String(jobIds.length) }));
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
			onOpenChange={(open) => {
				if (!open && !busy()) props.onClose();
			}}
		>
			<DialogContent class="sm:max-w-dialog-xl" closeDisabled={busy()}>
				<DialogHeader>
					<DialogTitle>
						{t("characterCropModal.detectCropCharactersExperimental")}
					</DialogTitle>
					<DialogDescription>
						{fileMode()
							? t("regions.ephemeral")
							: t(
									"characterCropModal.detectPersonsInTheImageUsingDghsImgutilsRs",
								)}
					</DialogDescription>
				</DialogHeader>
				<fieldset
					disabled={busy()}
					class="min-w-0 space-y-3 overflow-y-auto overscroll-contain region-body"
				>
					<Show when={!editing()}>
						<Button
							variant="outline"
							size="sm"
							onClick={() => {
								setFileMode((v) => !v);
								setError("");
								setNotice("");
								setSamples(null);
								setFile(null);
							}}
						>
							{fileMode() ? t("regions.whole") : t("regions.file")}
						</Button>
					</Show>
					<Show
						when={!fileMode()}
						fallback={
							<div class="space-y-3">
								<Input
									type="file"
									accept="image/*"
									aria-label={t("regions.file")}
									onChange={(e) => {
										setFile(e.currentTarget.files?.[0] ?? null);
										setSamples(null);
									}}
								/>
								<Checkbox
									checked={transparent()}
									onChange={(v) => {
										setTransparent(v);
										setSamples(null);
										setPreview(null);
									}}
								>
									<CheckboxControl />
									<CheckboxLabel>{t("regions.transparent")}</CheckboxLabel>
								</Checkbox>
								<Button
									disabled={!file()}
									onClick={() =>
										void run(async () => {
											const current = file();
											if (!current) return;
											const key = epoch;
											const output = await props.api.detectAndCropCharacters({
												file: current,
												transparent: transparent(),
											});
											if (key === epoch) setSamples(output);
										})
									}
								>
									{t("regions.detect")}
								</Button>
								<Show when={samples()}>
									{(result) => (
										<div class="grid grid-cols-2 gap-3">
											<For
												each={result().detections}
												fallback={
													<p>
														{t(
															"characterCropModal.noPersonsDetectedInThisImage",
														)}
													</p>
												}
											>
												{(sample) => (
													<a
														download={`crop-${sample.index + 1}.${sample.format}`}
														href={`data:image/${sample.format};base64,${sample.imageBase64}`}
													>
														<img
															class="max-h-60 w-full object-contain"
															src={`data:image/${sample.format};base64,${sample.imageBase64}`}
															alt={sample.label}
														/>
														{t("characterCropModal.downloadCrop")}
													</a>
												)}
											</For>
										</div>
									)}
								</Show>
							</div>
						}
					>
						<Show
							when={editing()}
							keyed
							fallback={
								<>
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
										<Checkbox
											checked={transparent()}
											onChange={(v) => {
												setTransparent(v);
												setPreview(null);
											}}
										>
											<CheckboxControl />
											<CheckboxLabel>{t("regions.transparent")}</CheckboxLabel>
										</Checkbox>
										<Checkbox
											checked={showExcluded()}
											onChange={(v) => {
												setShowExcluded(v);
												setSelected([]);
											}}
										>
											<CheckboxControl />
											<CheckboxLabel>{t("regions.showExcluded")}</CheckboxLabel>
										</Checkbox>
									</div>
									<div class="grid min-w-0 gap-3 md:grid-cols-2">
										<div class="relative mx-auto h-fit w-fit max-w-full">
											<img
												class="block region-image max-w-full"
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
																	? "region-box absolute border-2 border-primary bg-primary/20"
																	: "region-box absolute border-2 border-background"
															}
															aria-pressed={
																selected().includes(row.id) ? "true" : "false"
															}
															onClick={() => toggle(row.id)}
														>
															<span class="absolute top-0 left-0 rounded-sm bg-background px-1 text-sm">
																{index() + 1}
															</span>
														</button>
													</Show>
												)}
											</For>
										</div>
										<div class="space-y-2">
											<For
												each={visible()}
												fallback={
													<p class="text-muted-foreground text-sm">
														{t("regions.empty")}
													</p>
												}
											>
												{(row, index) => (
													<div class="flex flex-wrap items-center gap-2 rounded-lg border p-2">
														<Checkbox
															checked={selected().includes(row.id)}
															disabled={row.stale}
															onChange={() => toggle(row.id)}
															class="flex min-h-11 items-center gap-2"
														>
															<CheckboxControl />
															<CheckboxLabel>
																{t("regions.region", {
																	number: String(index() + 1),
																})}{" "}
																{row.label} · {t(`regions.${row.state}`)}{" "}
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
																	setPreview(null);
																	setEditing(row);
																}}
															>
																{t("actions.edit")}
															</Button>
															<Button
																size="sm"
																variant="outline"
																onClick={() =>
																	void run(async () => {
																		const key = epoch;
																		const crop = await props.api.renderRegion({
																			...regionRef(row),
																			transparent: transparent(),
																		});
																		if (epoch === key) setPreview(crop);
																	})
																}
															>
																{t("duplicates.preview")}
															</Button>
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
															<Show
																when={
																	preview()?.regionId === row.id && preview()
																}
																keyed
															>
																{(crop) => (
																	<>
																		<img
																			class="max-h-48 w-full object-contain bg-checkerboard"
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
														</Show>
													</div>
												)}
											</For>
										</div>
									</div>
									<div class="sticky bottom-0 flex flex-wrap items-center gap-2 border-t bg-background py-2">
										<span class="text-sm">
											{t("regions.selected", {
												count: String(checked().length),
											})}
										</span>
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
										<Button
											variant="secondary"
											disabled={
												!checked().some((r) => r.state === "registered")
											}
											onClick={() => batch("tag")}
										>
											{t("regions.tagSelected")}
										</Button>
									</div>
								</>
							}
						>
							{(row) => (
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
							)}
						</Show>
					</Show>
				</fieldset>
				<output class="text-muted-foreground text-sm">
					{busy() ? t("regions.working") : notice()}
				</output>
				<Show when={error()}>
					<p role="alert" class="text-destructive text-sm">
						{error()}
					</p>
				</Show>
			</DialogContent>
		</Dialog>
	);
}
