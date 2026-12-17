import { useRegionOverlay } from "./region-overlay";
import { SimilarRegionsDialog } from "./similar-regions-dialog";
import { createRegionTargetSearch } from "./region-target-search";
import { watchRegionTags } from "./region-job-events";
import {
	createEffect,
	createSignal,
	For,
	onCleanup,
	onSettled,
	Show,
	untrack,
} from "solid-js";
import { createRegionPreviews } from "./region-previews";
import { Link, useNavigate, useLocation } from "@tanstack/solid-router";
import { t } from "@solid-imager/i18n";
import type { MediaDetails } from "@solid-imager/core/media";
import {
	regionKinds,
	type RegionChange,
	type MediaRegion,
	type RegionTarget,
} from "@solid-imager/core/tagging";
import type {
	MediaRuntimeValue,
	MediaRuntimeClient,
} from "./media-runtime-context";
import {
	regionRef,
	regionChanged,
	CharacterCropModal,
} from "./character-crop-modal";
import { Input } from "../primitives/input";
import { Button } from "../primitives/button";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../primitives/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "../primitives/dialog";

type Api = MediaRuntimeClient["ai"];
const names = {
	character: "labels.character",
	tag: "mediaSidebar.positiveTags",
	ip: "regions.work",
	category: "regions.category",
	collection: "statisticsScreen.collection",
	project: "labels.project",
} as const;
const groupNames = {
	...names,
	character: "labels.characters",
	ip: "aiTaggingModal.iPsSeries",
	tag: "oppaiOracleModal.generalTags",
} as const;
const groupOrder = [
	"character",
	"ip",
	"tag",
	...regionKinds.filter(
		(kind) => kind !== "character" && kind !== "ip" && kind !== "tag",
	),
] as const;
const selectedStyle =
	"border-primary bg-accent text-primary hover:bg-accent hover:text-primary";
function Targets(
	props: {
		api: Api;
		toggle: (item: RegionTarget, remove: boolean) => void;
	} & (
		| { grouped: true; items: MediaRegion["links"] }
		| { grouped?: false; items: RegionTarget[] }
	),
) {
	const { kind, query, matches, failed, search, selectKind, editQuery } =
		createRegionTargetSearch((input) => props.api.regionTargets(input));
	let timer: ReturnType<typeof setTimeout> | undefined;
	onCleanup(() => clearTimeout(timer));
	function removeButton(item: RegionTarget) {
		return (
			<Button
				type="button"
				variant="ghost"
				class="size-8 shrink-0 p-0"
				aria-label={t("relationsEditor.removeSelection", { name: item.name })}
				onClick={() => props.toggle(item, true)}
			>
				×
			</Button>
		);
	}
	return (
		<div class="space-y-2">
			<Show
				when={props.grouped && props.items}
				fallback={
					<div class="flex flex-wrap gap-1">
						<For each={props.items}>
							{(item) => (
								<span class="inline-flex max-w-full items-center gap-1 rounded-md bg-secondary pl-2 text-sm break-all">
									{t(names[item.kind])} · {item.name} {removeButton(item)}
								</span>
							)}
						</For>
					</div>
				}
			>
				{(links) => (
					<For each={groupOrder}>
						{(group) => {
							const items = () =>
								links()
									.filter((item) => item.kind === group)
									.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0));
							return (
								<Show when={items().length}>
									<h3 class="mb-2 font-semibold text-sm">
										{t(groupNames[group])}
									</h3>
									<div class="flex flex-wrap gap-1">
										<For each={items()}>
											{(item) => (
												<span class="inline-flex max-w-full items-center gap-1 rounded-md bg-secondary pl-2 text-sm break-all">
													{item.name}
													{item.confidence !== null &&
														item.origin === "ai" &&
														(group === "tag" || group === "character") && (
															<span class="text-xs opacity-70">
																({(item.confidence * 100).toFixed(1)}%)
															</span>
														)}{" "}
													{removeButton(item)}
												</span>
											)}
										</For>
									</div>
								</Show>
							);
						}}
					</For>
				)}
			</Show>
			<div class="flex flex-wrap items-center gap-1">
				<select
					class="h-11 max-w-full rounded-md border border-input bg-card px-2 text-sm sm:h-9"
					aria-label={t("regions.targetType")}
					value={kind()}
					onChange={(e) => {
						clearTimeout(timer);
						const value = regionKinds.find((k) => k === e.currentTarget.value);
						if (value) void selectKind(value);
					}}
				>
					<For each={regionKinds}>
						{(value) => <option value={value}>{t(names[value])}</option>}
					</For>
				</select>
				<Input
					class="flex-1 basis-28"
					placeholder={t("regions.targets")}
					aria-label={t("regions.targets")}
					value={query()}
					onInput={(e) => {
						clearTimeout(timer);
						const text = e.currentTarget.value;
						editQuery(text);
						if (text.trim()) timer = setTimeout(() => void search(), 300);
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							clearTimeout(timer);
							void search();
						}
					}}
				/>
				<Button
					variant="outline"
					onClick={() => {
						clearTimeout(timer);
						void search();
					}}
				>
					{t("actions.search")}
				</Button>
			</div>
			<Show when={failed()}>
				<p role="alert">{t("regions.error")}</p>
			</Show>
			<div class="flex max-h-40 flex-wrap gap-1 overflow-y-auto">
				<For
					each={matches().filter(
						(item) =>
							!props.items.some(
								(old) => old.kind === item.kind && old.id === item.id,
							),
					)}
				>
					{(item) => (
						<Button
							size="sm"
							variant="outline"
							onClick={() => props.toggle(item, false)}
						>
							+ {item.name}
						</Button>
					)}
				</For>
			</div>
		</div>
	);
}
function Crop(props: {
	preview: ReturnType<typeof createRegionPreviews>;
	row: MediaRegion;
}) {
	const crop = () => props.preview(props.row.id);
	return (
		<Show
			when={crop()}
			fallback={
				<span>
					{crop() === null ? t("regions.previewFailed") : t("regions.working")}
				</span>
			}
		>
			{(image) => (
				<img
					src={`data:image/${image().format};base64,${image().imageBase64}`}
					class="max-h-60 w-full rounded-lg bg-muted object-contain"
					alt={props.row.label}
				/>
			)}
		</Show>
	);
}
const GALLERY_PAGE_SIZE = 24;
function Gallery(props: { runtime: MediaRuntimeValue; onClose: () => void }) {
	const [items, setItems] = createSignal<RegionTarget[]>([]);
	const [same, setSame] = createSignal(true),
		[parents, setParents] = createSignal(false),
		[favorite, setFavorite] = createSignal(false);
	const [results, setResults] = createSignal<Awaited<
		ReturnType<Api["searchRegions"]>
	> | null>(null);
	const [offset, setOffset] = createSignal(0),
		[error, setError] = createSignal(false),
		[busy, setBusy] = createSignal(false);
	const preview = createRegionPreviews(
		() => (parents() ? [] : (results()?.slice(0, GALLERY_PAGE_SIZE) ?? [])),
		() => false,
		(input) => props.runtime.client.ai.renderRegion(input),
	);
	function resetResults() {
		setResults(null);
		setOffset(0);
		setError(false);
	}
	async function search(page: number) {
		setBusy(true);
		setError(false);
		try {
			const rows = await props.runtime.client.ai.searchRegions({
				targets: items(),
				sameRegion: same(),
				groupByMedia: parents(),
				limit: GALLERY_PAGE_SIZE + 1,
				offset: page,
				favorite: favorite(),
				rating: 0,
			});
			setResults(rows);
			setOffset(page);
		} catch {
			setError(true);
		} finally {
			setBusy(false);
		}
	}
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) props.onClose();
			}}
		>
			<DialogContent class="sm:max-w-dialog-xl">
				<DialogTitle>{t("regions.gallery")}</DialogTitle>
				<DialogDescription>{t("regions.registeredOnly")}</DialogDescription>
				<fieldset
					disabled={busy()}
					class="region-body min-w-0 space-y-3 overflow-y-auto overscroll-contain"
				>
					<Targets
						api={props.runtime.client.ai}
						items={items()}
						toggle={(item, remove) => {
							resetResults();
							setItems((old) =>
								remove
									? old.filter((v) => v.kind !== item.kind || v.id !== item.id)
									: [...old, item],
							);
						}}
					/>
					<div class="flex flex-wrap items-center gap-2">
						<Checkbox
							class="flex min-h-11 items-center gap-2"
							checked={same()}
							onChange={(value) => {
								setSame(value);
								resetResults();
							}}
						>
							<CheckboxControl />
							<CheckboxLabel>{t("regions.same")}</CheckboxLabel>
						</Checkbox>
						<Checkbox
							class="flex min-h-11 items-center gap-2"
							checked={parents()}
							onChange={(value) => {
								setParents(value);
								resetResults();
							}}
						>
							<CheckboxControl />
							<CheckboxLabel>{t("regions.parents")}</CheckboxLabel>
						</Checkbox>
						<Checkbox
							class="flex min-h-11 items-center gap-2"
							checked={favorite()}
							onChange={(value) => {
								setFavorite(value);
								resetResults();
							}}
						>
							<CheckboxControl />
							<CheckboxLabel>
								{t("mediaActivityControls.favorite")}
							</CheckboxLabel>
						</Checkbox>
						<Button onClick={() => void search(0)}>
							{t("regions.gallery")}
						</Button>
					</div>
					<Show when={error()}>
						<p role="alert">{t("regions.error")}</p>
					</Show>
					<Show when={!results() && !error()}>
						<p class="text-sm text-muted-foreground" aria-live="polite">
							{busy() ? t("regions.working") : t("regions.searchHint")}
						</p>
					</Show>
					<Show when={results()}>
						{(rows) => (
							<>
								<div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
									<For
										each={rows().slice(0, GALLERY_PAGE_SIZE)}
										fallback={<p>{t("regions.noResults")}</p>}
									>
										{(row, index) => (
											<div class="flex min-w-0 flex-col gap-1">
												<Link
													class="flex min-w-0 flex-col gap-1 rounded-lg border p-2 text-sm break-all hover:bg-muted"
													to="/sources/$mediaSourceId/$mediaId"
													params={{
														mediaSourceId: row.mediaSourceId,
														mediaId: row.mediaId,
													}}
													hash={`region-${row.id}`}
													onClick={props.onClose}
												>
													<Show
														when={parents()}
														fallback={<Crop preview={preview} row={row} />}
													>
														<img
															class="max-h-60 w-full object-contain"
															src={props.runtime.contentUrl(
																row.mediaSourceId,
																row.mediaId,
															)}
															alt={row.label}
														/>
													</Show>
													{row.label ||
														t("regions.region", {
															number: String(index() + 1),
														})}
												</Link>
												<Show when={!parents() && preview(row.id) === null}>
													<Button
														variant="outline"
														onClick={() => preview.retry(row.id)}
													>
														{t("actions.retry")}
													</Button>
												</Show>
											</div>
										)}
									</For>
								</div>
								<div class="flex gap-2">
									<Button
										variant="outline"
										disabled={!offset()}
										onClick={() => void search(offset() - GALLERY_PAGE_SIZE)}
									>
										{t("actions.previous")}
									</Button>
									<Button
										variant="outline"
										disabled={rows().length <= GALLERY_PAGE_SIZE}
										onClick={() => void search(offset() + GALLERY_PAGE_SIZE)}
									>
										{t("actions.next")}
									</Button>
								</div>
							</>
						)}
					</Show>
				</fieldset>
			</DialogContent>
		</Dialog>
	);
}
function Editor(props: {
	onDirty: (value: boolean) => void;
	row: MediaRegion;
	api: Api;
	change: (input: RegionChange) => void;
}) {
	const preview = createRegionPreviews(
		() => [props.row],
		() => false,
		(input) => props.api.renderRegion(input),
	);
	const initial = untrack(() => props.row);
	const ref = () => regionRef(props.row);
	const [label, setLabel] = createSignal(initial.label),
		[description, setDescription] = createSignal(initial.description),
		[rating, setRating] = createSignal(initial.rating),
		[favorite, setFavorite] = createSignal(initial.favorite);
	const save = () =>
		props.change({
			...ref(),
			action: "metadata",
			metadata: {
				label: label(),
				description: description(),
				rating: rating(),
				favorite: favorite(),
			},
		});
	const dirty = () =>
		label() !== props.row.label ||
		description() !== props.row.description ||
		rating() !== props.row.rating ||
		favorite() !== props.row.favorite;
	const reportDirty = untrack(() => props.onDirty);
	createEffect(dirty, (value) => reportDirty(value));
	onCleanup(() => reportDirty(false));
	return (
		<div class="space-y-3 text-sm">
			<Crop preview={preview} row={props.row} />
			<Show when={preview(props.row.id) === null}>
				<Button variant="outline" onClick={() => preview.retry(props.row.id)}>
					{t("actions.retry")}
				</Button>
			</Show>
			<label class="block">
				{t("labels.name")}
				<Input
					value={label()}
					onInput={(e) => setLabel(e.currentTarget.value)}
				/>
			</label>
			<label class="block">
				{t("labels.description")}
				<Input
					value={description()}
					onInput={(e) => setDescription(e.currentTarget.value)}
				/>
			</label>
			<fieldset class="grid min-w-0 grid-cols-6 gap-1">
				<legend class="mb-1 text-sm">{t("sortOptions.rating")}</legend>
				<For each={[0, 1, 2, 3, 4, 5]}>
					{(value) => (
						<Button
							type="button"
							variant="outline"
							class={rating() === value ? selectedStyle : ""}
							aria-pressed={rating() === value}
							onClick={() => setRating(value)}
						>
							{value}
						</Button>
					)}
				</For>
			</fieldset>
			<div class="flex flex-wrap items-center justify-between gap-2">
				<Checkbox
					class="flex min-h-11 items-center gap-2"
					checked={favorite()}
					onChange={setFavorite}
				>
					<CheckboxControl />
					<CheckboxLabel>{t("mediaActivityControls.favorite")}</CheckboxLabel>
				</Checkbox>
				<Button onClick={save} disabled={!dirty()}>
					{t("actions.save")}
				</Button>
			</div>
			<Show when={dirty()}>
				<output class="block text-xs text-muted-foreground">
					{t("regions.saveFirst")}
				</output>
			</Show>
			<fieldset disabled={dirty()} class="min-w-0 space-y-3">
				<Targets
					api={props.api}
					items={props.row.links}
					grouped
					toggle={(item, remove) =>
						props.change({
							...ref(),
							action: "link",
							targetId: item.id,
							kind: item.kind,
							remove,
						})
					}
				/>
				<div class="flex flex-wrap gap-2">
					<Button
						variant="outline"
						onClick={() => props.change({ ...ref(), action: "tag" })}
					>
						{t("regions.tag")}
					</Button>
					<Button
						variant="outline"
						disabled={!props.row.links.some((item) => item.kind === "tag")}
						onClick={() => props.change({ ...ref(), action: "promote" })}
					>
						{t("regions.promote")}
					</Button>
				</div>
			</fieldset>
			<Show when={props.row.viewedAt}>
				{(time) => (
					<p>
						{t("regions.visited", { time: new Date(time()).toLocaleString() })}
					</p>
				)}
			</Show>
		</div>
	);
}
export function RegionInspector(props: {
	onDirty: (value: boolean) => void;
	confirmSelection: (action: () => void) => void;
	runtime: MediaRuntimeValue;
	media: MediaDetails;
	onSelect: (mediaId: string | null) => void;
	onUpdate?: () => void;
}) {
	const overlay = useRegionOverlay();
	const navigate = useNavigate();
	const hash = useLocation({ select: (location) => location.hash });
	const [dirty, setDirty] = createSignal(false);
	const [active, setActive] = createSignal(""),
		[rows, setRows] = createSignal<MediaRegion[]>([]);
	const [modal, setModal] = createSignal(false),
		[gallery, setGallery] = createSignal(false),
		[busy, setBusy] = createSignal(false),
		[error, setError] = createSignal("");
	const api = () => props.runtime.client.ai;
	const [similar, setSimilar] = createSignal(false);
	const current = () => rows().find((r) => r.id === active());
	let epoch = 0;
	let pendingReload = false;
	onCleanup(
		watchRegionTags((id) => {
			if (props.media.id === id) reload();
		}),
	);
	async function refresh(input?: RegionChange, requestedId?: string) {
		const id = props.media.id;
		const token = ++epoch;
		setBusy(true);
		setError("");
		try {
			let data = input
				? await api().changeRegion(input)
				: await api().listRegions({ mediaId: id });
			if (token !== epoch) return;

			if (!input && requestedId) {
				const target = data.find(
					(r) => r.id === requestedId && !r.stale && r.state === "registered",
				);
				if (target) {
					try {
						data = await api().changeRegion({
							...regionRef(target),
							action: "view",
						});
					} catch {
						if (token === epoch) setError(t("regions.error"));
					}
					if (token !== epoch) return;
				}
			}
			const registered = data.filter(
				(r) => !r.stale && r.state === "registered",
			);
			const previous = current();
			if (dirty() && previous && !input) {
				// A completed tag job can advance the revision while metadata is being edited.
				// Preserve the editor and only advance its reference if its base fields still match.
				const fresh = registered.find((r) => r.id === previous.id);
				if (
					!fresh ||
					fresh.label !== previous.label ||
					fresh.description !== previous.description ||
					fresh.favorite !== previous.favorite ||
					fresh.rating !== previous.rating
				) {
					setError(t("regions.stale"));
					return;
				}
			}
			setRows(registered);
			const selected = requestedId ?? active();
			const found = registered.some((r) => r.id === selected);
			setActive(found ? selected : "");
			props.onSelect(found ? id : null);
			if (input?.action === "promote") props.onUpdate?.();
		} catch (e) {
			if (token === epoch)
				setError(e instanceof Error ? e.message : t("regions.error"));
		} finally {
			if (token === epoch) {
				setBusy(false);
				if (pendingReload) {
					pendingReload = false;
					reload();
				}
			}
		}
	}
	function select(row?: MediaRegion) {
		if ((row?.id ?? "") === active()) return;
		props.confirmSelection(
			() =>
				void navigate({
					hash: row ? `region-${row.id}` : "",
					search: true,
					state: true,
					resetScroll: false,
					ignoreBlocker: true,
				}),
		);
	}
	const reload = () => {
		if (busy()) {
			pendingReload = true;
			return;
		}
		void refresh();
	};
	if (overlay) {
		onSettled(() => overlay.connect({ rows, active, busy, select }));
		createEffect(active, (id) => {
			overlay.setVisible(Boolean(id));
		});
	}
	let loadedMedia = "";
	createEffect(
		() => [props.media.id, hash()] as const,
		([id, fragment]) =>
			untrack(() => {
				const requestedId = fragment.match(/^#?region-(.+)$/)?.[1] ?? "";
				setSimilar(false);
				setModal(false);
				setGallery(false);
				if (loadedMedia !== id) {
					loadedMedia = id;
					setActive("");
					setRows([]);
					props.onSelect(null);
					void refresh(undefined, requestedId);
					return;
				}
				const target = rows().find((row) => row.id === requestedId);
				setActive(target?.id ?? "");
				props.onSelect(target ? id : null);
				if (target) void refresh({ ...regionRef(target), action: "view" });
				else if (requestedId || busy()) void refresh(undefined, requestedId);
			}),
	);
	regionChanged.addEventListener("change", reload);
	onCleanup(() => {
		epoch++;
		regionChanged.removeEventListener("change", reload);
	});
	return (
		<div class="space-y-3">
			<fieldset disabled={busy()} class="min-w-0 space-y-3">
				<div class="flex flex-wrap items-center gap-1">
					<h2 class="mr-auto text-sm font-semibold">{t("regions.title")}</h2>
					<Button
						size="sm"
						variant="outline"
						disabled={dirty()}
						onClick={() => setModal(true)}
					>
						{t("regions.manage")}
					</Button>
					<Button
						size="sm"
						variant="outline"
						disabled={dirty()}
						onClick={() => setGallery(true)}
					>
						{t("regions.gallery")}
					</Button>
				</div>
				<div class="flex flex-wrap gap-1">
					<Show when={rows().length}>
						<Button
							size="sm"
							variant="outline"
							aria-pressed={!current()}
							class={!current() ? selectedStyle : ""}
							onClick={() => select()}
						>
							{t("regions.whole")}
						</Button>
						<For each={rows()}>
							{(row, index) => (
								<Button
									size="sm"
									variant="outline"
									aria-pressed={active() === row.id}
									class={active() === row.id ? selectedStyle : ""}
									onClick={() => select(row)}
								>
									{index() + 1} ·{" "}
									{row.label ||
										row.links.find((item) => item.kind === "character")?.name ||
										t("regions.registered")}
								</Button>
							)}
						</For>
					</Show>
				</div>
				<Show when={current()}>
					{(row) => (
						<>
							<Button
								type="button"
								variant="outline"
								disabled={dirty()}
								onClick={() => setSimilar(true)}
							>
								{t("regions.similar")}
							</Button>

							<Show when={row().id} keyed>
								{(id) => (
									<Editor
										onDirty={(value) => {
											setDirty(value);
											props.onDirty(value);
										}}
										row={row()}
										api={api()}
										change={(input) => {
											if ("id" in input && input.id === id) void refresh(input);
										}}
									/>
								)}
							</Show>
						</>
					)}
				</Show>
			</fieldset>
			<Show when={error()}>
				<p role="alert">{error()}</p>
			</Show>
			<Show when={similar() && current()} keyed>
				{(row) => (
					<SimilarRegionsDialog
						runtime={props.runtime}
						anchor={regionRef(row)}
						onClose={() => setSimilar(false)}
					/>
				)}
			</Show>
			<Show when={gallery()}>
				<Gallery
					runtime={props.runtime}

					onClose={() => setGallery(false)}
				/>
			</Show>
			<Show when={modal()}>
				<CharacterCropModal
					jobs={props.runtime.client.jobs}
					isOpen
					api={api()}
					media={props.media}
					imageUrl={props.runtime.contentUrl(
						props.media.mediaSourceId,
						props.media.id,
						props.media.modifiedAt,
					)}
					onClose={() => setModal(false)}
				/>
			</Show>
		</div>
	);
}
