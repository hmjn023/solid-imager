import { debounce } from "@solid-primitives/scheduled";
import { createRegionTargetSearch } from "./region-target-search";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	onCleanup,
	Show,
	untrack,
} from "solid-js";
import { createRegionPreviews } from "./region-previews";
import { Link } from "@tanstack/solid-router";
import { t } from "@solid-imager/i18n";
import type { Character } from "@solid-imager/core/characters";
import type { Ip } from "@solid-imager/core/ips";
import type { Project } from "@solid-imager/core/projects";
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
import { regionRef } from "./character-crop-modal";
import {
	MediaDescriptionSection,
	MediaPositiveTagsSection,
	MediaRelationsSection,
} from "./media-detail-metadata";
import { ActivityControlsSection } from "./media-activity-controls";
import { MediaTagEditor } from "./media-tag-editor";
import { RelationsEditor } from "./relations-editor";
import type { TagDictionaryLookup } from "../search/tag-dictionary-browser";
import { Badge } from "../primitives/badge";
import { Input } from "../primitives/input";
import { Button } from "../primitives/button";
import { toast } from "../primitives/toast";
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
export type RegionMetadataSupport = {
	allProjects: Project[];
	allIps: Ip[];
	allCharacters: Character[];
	isProjectsLoading?: boolean;
	isAllIpsLoading?: boolean;
	isAllCharactersLoading?: boolean;
	onProjectCreate: (name: string) => Promise<{ id: string }>;
	onIpCreate: (name: string) => Promise<{ id: string }>;
	onCharacterCreate: (name: string) => Promise<{ id: string }>;
	tagDictionaryLookup?: TagDictionaryLookup;
	onSearchTag?: (tagName: string) => void;
};
const names = {
	character: "labels.character",
	tag: "mediaSidebar.positiveTags",
	ip: "regions.work",
	category: "regions.category",
	collection: "statisticsScreen.collection",
	project: "labels.project",
} as const;
function formatLinkSource(item: MediaRegion["links"][number]) {
	if (item.origin !== "ai") {
		return t("mediaSidebar.sourceValue", { value0: "manual" });
	}
	return t("mediaSidebar.sourceValue", {
		value0:
			item.confidence !== null
				? `AI (${(item.confidence * 100).toFixed(1)}%)`
				: "AI",
	});
}
function Targets(props: {
	api: Api;
	items: RegionTarget[];
	toggle: (item: RegionTarget, remove: boolean) => void;
	kinds?: readonly RegionTarget["kind"][];
	showItems?: boolean;
}) {
	const availableKinds = () => props.kinds ?? regionKinds;
	const { kind, query, matches, failed, search, selectKind, editQuery } =
		createRegionTargetSearch(
			(input) => props.api.regionTargets(input),
			availableKinds()[0] ?? "tag",
		);
	const scheduleSearch = debounce(() => void search(), 300);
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
			<Show when={props.showItems !== false}>
				<div class="flex flex-wrap gap-1">
					<For each={props.items}>
						{(item) => (
							<span class="inline-flex max-w-full items-center gap-1 rounded-md bg-secondary pl-2 text-sm break-all">
								{t(names[item.kind])} · {item.name} {removeButton(item)}
							</span>
						)}
					</For>
				</div>
			</Show>
			<div class="flex flex-wrap items-center gap-1">
				<select
					class="h-11 max-w-full rounded-md border border-input bg-card px-2 text-sm sm:h-9"
					aria-label={t("regions.targetType")}
					value={kind()}
					onChange={(e) => {
						scheduleSearch.clear();
						const value = availableKinds().find(
							(k) => k === e.currentTarget.value,
						);
						if (value) void selectKind(value);
					}}
				>
					<For each={availableKinds()}>
						{(value) => <option value={value}>{t(names[value])}</option>}
					</For>
				</select>
				<Input
					class="flex-1 basis-28"
					placeholder={t("regions.targets")}
					aria-label={t("regions.targets")}
					value={query()}
					onInput={(e) => {
						scheduleSearch.clear();
						const text = e.currentTarget.value;
						editQuery(text);
						if (text.trim()) scheduleSearch();
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							scheduleSearch.clear();
							void search();
						}
					}}
				/>
				<Button
					variant="outline"
					onClick={() => {
						scheduleSearch.clear();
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
export function RegionGalleryDialog(props: {
	runtime: MediaRuntimeValue;
	onClose: () => void;
}) {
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
export function RegionMetadataEditor(props: {
	onDirty: (value: boolean) => void;
	row: MediaRegion;
	metadataSupport: RegionMetadataSupport;
	change: (input: RegionChange) => void;
	mutate: (input: RegionChange) => Promise<void>;
	api?: Api;
	busy?: boolean;
}) {
	const ref = () => regionRef(props.row);
	const [editingLabel, setEditingLabel] = createSignal(false);
	const [savingLabel, setSavingLabel] = createSignal(false);
	const [labelDraft, setLabelDraft] = createSignal("");
	const [editingDescription, setEditingDescription] = createSignal(false);
	const [descriptionDirty, setDescriptionDirty] = createSignal(false);
	const [savingActivity, setSavingActivity] = createSignal(false);
	const [editingTags, setEditingTags] = createSignal(false);
	const [relationsDirty, setRelationsDirty] = createSignal(false);
	const [tagsDirty, setTagsDirty] = createSignal(false);
	const [addingExtra, setAddingExtra] = createSignal(false);

	const labelDirty = () => editingLabel() && labelDraft() !== props.row.label;
	const anyDirty = () =>
		labelDirty() || descriptionDirty() || relationsDirty() || tagsDirty();
	const reportDirty = untrack(() => props.onDirty);
	createEffect(anyDirty, (value) => {
		reportDirty(value);
	});
	onCleanup(() => reportDirty(false));

	const saveMetadata = (
		patch: Partial<{
			label: string;
			description: string;
			rating: number;
			favorite: boolean;
		}>,
	) =>
		props.mutate({
			...ref(),
			action: "metadata",
			metadata: {
				label: patch.label ?? props.row.label,
				description: patch.description ?? props.row.description,
				rating: patch.rating ?? props.row.rating,
				favorite: patch.favorite ?? props.row.favorite,
			},
		});

	const handleSaveLabel = async () => {
		if (savingLabel() || props.busy) return;
		setSavingLabel(true);
		try {
			await saveMetadata({ label: labelDraft() });
			setEditingLabel(false);
		} catch {
			toast.error(t("regions.error"));
		} finally {
			setSavingLabel(false);
		}
	};

	const saveActivity = async (
		patch: Partial<{ rating: number; favorite: boolean }>,
	) => {
		if (savingActivity() || props.busy) return;
		setSavingActivity(true);
		try {
			await saveMetadata(patch);
		} catch {
			toast.error(t("mediaActivityControls.couldNotSaveMediaPreferences"));
		} finally {
			setSavingActivity(false);
		}
	};

	const lastViewed = createMemo(() =>
		props.row.viewedAt ? new Date(props.row.viewedAt) : null,
	);
	const projectLinks = createMemo(() =>
		props.row.links
			.filter((item) => item.kind === "project")
			.map((item) => ({ id: item.id, name: item.name })),
	);
	const ipLinks = createMemo(() =>
		props.row.links
			.filter((item) => item.kind === "ip")
			.map((item) => ({ id: item.id, name: item.name })),
	);
	const characterLinks = createMemo(() =>
		props.row.links
			.filter((item) => item.kind === "character")
			.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))
			.map((item) => ({
				id: item.id,
				name: item.name,
				title: item.origin === "ai" ? formatLinkSource(item) : undefined,
			})),
	);
	const tagLinks = createMemo(() =>
		props.row.links
			.filter((item) => item.kind === "tag")
			.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))
			.map((item) => ({
				id: item.id,
				name: item.name,
				source: item.origin === "ai" ? "AI" : "manual",
				sourceTitle: formatLinkSource(item),
			})),
	);
	const extraLinks = createMemo(() =>
		props.row.links.filter(
			(item) => item.kind === "category" || item.kind === "collection",
		),
	);
	const relationGroups = [
		{
			title: t("labels.projects"),
			items: projectLinks,
			preserveCase: false,
		},
		{
			title: t("labels.ips"),
			items: ipLinks,
			preserveCase: true,
		},
		{
			title: t("labels.characters"),
			items: characterLinks,
			preserveCase: false,
		},
	];
	const linkTarget = (
		kind: RegionTarget["kind"],
		targetId: string,
		remove: boolean,
	) =>
		props.mutate({
			...ref(),
			action: "link",
			kind,
			targetId,
			remove,
		});

	return (
		<div class="divide-y divide-border text-sm [&>div]:py-4">
			<div class="space-y-2 pt-0!">
				<div class="flex items-start justify-between gap-2">
					<h2 class="font-semibold text-sm">{t("labels.name")}</h2>
					<Show when={!editingLabel()}>
						<Button
							class="min-h-11 lg:min-h-8"
							disabled={props.busy}
							size="sm"
							variant="outline"
							onClick={() => {
								setLabelDraft(props.row.label);
								setEditingLabel(true);
							}}
							type="button"
						>
							{t("actions.edit")}
						</Button>
					</Show>
				</div>
				<Show
					when={editingLabel()}
					fallback={
						<div class="rounded-md bg-muted p-3 text-sm break-words">
							{props.row.label || "—"}
						</div>
					}
				>
					<Input
						aria-label={t("labels.name")}
						disabled={savingLabel()}
						value={labelDraft()}
						onInput={(e) => setLabelDraft(e.currentTarget.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter") {
								e.preventDefault();
								void handleSaveLabel();
							}
						}}
					/>
					<div class="flex flex-col gap-2 lg:flex-row">
						<Button
							aria-busy={savingLabel()}
							class="min-h-11 w-full lg:min-h-8 lg:w-auto"
							disabled={savingLabel() || props.busy}
							onClick={() => {
								void handleSaveLabel();
							}}
							size="sm"
						>
							{savingLabel() ? t("status.saving") : t("actions.save")}
						</Button>
						<Button
							class="min-h-11 w-full lg:min-h-8 lg:w-auto"
							disabled={savingLabel()}
							onClick={() => {
								setLabelDraft(props.row.label);
								setEditingLabel(false);
							}}
							size="sm"
							variant="outline"
						>
							{t("actions.cancel")}
						</Button>
					</div>
				</Show>
			</div>
			<MediaDescriptionSection
				description={props.row.description}
				editing={editingDescription()}
				onEditingChange={setEditingDescription}
				onDirtyChange={setDescriptionDirty}
				onSave={async (description) => {
					await saveMetadata({ description });
				}}
			/>
			<ActivityControlsSection
				favorite={props.row.favorite}
				rating={props.row.rating}
				pending={savingActivity() || Boolean(props.busy)}
				lastViewed={lastViewed()}
				onFavoriteChange={(favorite) => void saveActivity({ favorite })}
				onRatingChange={(rating) => void saveActivity({ rating })}
			/>
			<div class="space-y-4">
				<MediaRelationsSection
					groups={relationGroups}
					action={
						<RelationsEditor
							disabled={
								Boolean(props.busy) ||
								props.metadataSupport.isProjectsLoading ||
								props.metadataSupport.isAllIpsLoading ||
								props.metadataSupport.isAllCharactersLoading
							}
							onDirtyChange={setRelationsDirty}
							groups={{
								projects: {
									title: t("labels.projects"),
									items: projectLinks(),
									available: props.metadataSupport.allProjects,
									add: (id) => linkTarget("project", id, false),
									remove: (id) => linkTarget("project", id, true),
									create: props.metadataSupport.onProjectCreate,
								},
								ips: {
									title: t("labels.ips"),
									items: ipLinks(),
									available: props.metadataSupport.allIps,
									add: (id) => linkTarget("ip", id, false),
									remove: (id) => linkTarget("ip", id, true),
									create: props.metadataSupport.onIpCreate,
								},
								characters: {
									title: t("labels.characters"),
									items: characterLinks(),
									available: props.metadataSupport.allCharacters,
									add: (id) => linkTarget("character", id, false),
									remove: (id) => linkTarget("character", id, true),
									create: props.metadataSupport.onCharacterCreate,
								},
							}}
						/>
					}
				/>
				<Show when={props.api || extraLinks().length > 0}>
					<div class="space-y-2">
						<div class="flex items-center justify-between gap-2">
							<h3 class="font-semibold text-sm">
								{t("regions.category")} · {t("statisticsScreen.collection")}
							</h3>
							<Show when={props.api}>
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={props.busy}
									onClick={() => setAddingExtra((open) => !open)}
								>
									{addingExtra() ? t("actions.close") : t("actions.add")}
								</Button>
							</Show>
						</div>
						<Show when={extraLinks().length > 0}>
							<div class="flex flex-wrap gap-2">
								<For each={extraLinks()}>
									{(item) => (
										<Badge variant="secondary" class="gap-1 pr-1">
											<span>
												{t(names[item.kind])} · {item.name}
											</span>
											<Button
												type="button"
												variant="ghost"
												class="size-5 shrink-0 p-0"
												disabled={props.busy}
												aria-label={t("relationsEditor.removeSelection", {
													name: item.name,
												})}
												onClick={() =>
													void linkTarget(item.kind, item.id, true).catch(() =>
														toast.error(t("regions.error")),
													)
												}
											>
												×
											</Button>
										</Badge>
									)}
								</For>
							</div>
						</Show>
						<Show when={addingExtra() ? props.api : undefined}>
							{(api) => (
								<Targets
									api={api()}
									kinds={["category", "collection"]}
									showItems={false}
									items={extraLinks().map((item) => ({
										kind: item.kind,
										id: item.id,
										name: item.name,
									}))}
									toggle={(item, remove) => {
										void linkTarget(item.kind, item.id, remove).catch(() =>
											toast.error(t("regions.error")),
										);
									}}
								/>
							)}
						</Show>
					</div>
				</Show>
			</div>
			<div class="space-y-3 pb-0!">
				<MediaPositiveTagsSection
					tags={tagLinks()}
					onSearchTag={props.metadataSupport.onSearchTag}
					wikiLookup={
						props.metadataSupport.tagDictionaryLookup?.dictionaryDetail
					}
					action={
						<MediaTagEditor
							disabled={props.busy}
							tags={tagLinks().map(({ id, name }) => ({ id, name }))}
							dictionary={props.metadataSupport.tagDictionaryLookup}
							open={editingTags()}
							onOpenChange={setEditingTags}
							onDirtyChange={setTagsDirty}
							onSave={async ({ expected, entries }) => {
								await props.mutate({
									...ref(),
									action: "tags",
									expected,
									entries,
								});
							}}
						/>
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
						disabled={tagLinks().length === 0}
						onClick={() => props.change({ ...ref(), action: "promote" })}
					>
						{t("regions.promote")}
					</Button>
				</div>
			</div>
		</div>
	);
}
