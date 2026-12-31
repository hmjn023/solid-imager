import { GenerationRecordContext } from "./media-runtime-context";
import { RegionMetadataEditor } from "./region-inspector";
import { useRegionWorkspace } from "./region-workspace-context";
import {
	MediaAuthorsSection,
	MediaAuthorRow,
	MediaDescriptionSection,
	MediaPositiveTagsSection,
	MediaRelationsSection,
	MediaTagBadge,
} from "./media-detail-metadata";
import { getLocale, t } from "@solid-imager/i18n";
import type { Character } from "@solid-imager/core/characters";
import type { Ip } from "@solid-imager/core/ips";
import type {
	MediaDetails,
	UpdatePositiveMediaTags,
} from "@solid-imager/core/media";
import type { Project } from "@solid-imager/core/projects";
// oxlint-disable-next-line typescript/no-deprecated -- TanStack Router's current Solid custom navigation-blocking API is exported under this deprecated annotation.
import { useBlocker } from "@tanstack/solid-router";
import {
	type Accessor,
	createMemo,
	createSignal,
	For,
	onSettled,
	Show,
	useContext,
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
} from "../primitives/alert-dialog";
import {
	formatBytes,
	formatMetadataDate,
	MediaDetailInspector,
	MediaDetailPlaceholderContext,
	MediaFileInformation,
} from "./media-detail-layout";
import { RelationsEditor } from "./relations-editor";
import { MediaTagEditor } from "./media-tag-editor";
import {
	MediaActivityControls,
	type MediaActivityApi,
} from "./media-activity-controls";
import { ClipboardCopy } from "../primitives/clipboard-copy";
import { CollapsibleRoot as Collapsible } from "../primitives/collapsible";
import type { TagDictionaryLookup } from "../search/tag-dictionary-browser";
import { ChevronDown } from "../workspace/icons";

export type MediaSidebarProps = {
	media: MediaDetails;
	regionRuntime?: import("./media-runtime-context").MediaRuntimeValue;
	activityApi: MediaActivityApi;
	tagDictionaryLookup?: TagDictionaryLookup;
	isUpdating?: Accessor<boolean>;
	projects: Project[];
	allProjects: Project[];
	allIps: Ip[];
	allCharacters: Character[];
	isProjectsLoading?: boolean;
	isAllIpsLoading?: boolean;
	isAllCharactersLoading?: boolean;
	onSearchTag?: (tagName: string) => void;
	onUpdate?: () => void;
	onPositiveTagsUpdate: (
		tags: Pick<UpdatePositiveMediaTags, "entries" | "expected">,
	) => Promise<void>;
	onDescriptionUpdate: (description: string) => void | Promise<void>;
	onProjectAdd: (projectId: string) => void | Promise<void>;
	onProjectRemove: (projectId: string) => void | Promise<void>;
	onProjectCreate: (name: string) => Promise<{ id: string }>;
	onIpAdd: (ipId: string) => void | Promise<void>;
	onIpRemove: (ipId: string) => void | Promise<void>;
	onIpCreate: (name: string) => Promise<{ id: string }>;
	onCharacterAdd: (characterId: string) => void | Promise<void>;
	onCharacterRemove: (characterId: string) => void | Promise<void>;
	onCharacterCreate: (name: string) => Promise<{ id: string }>;
};

export function MediaSidebar(props: MediaSidebarProps) {
	const workspace = useRegionWorkspace();
	const isPlaceholder = useContext(MediaDetailPlaceholderContext);
	const tags = createMemo(() => props.media.tags || []);
	const [editingTags, setEditingTags] = createSignal(false);
	const [tagsDirty, setTagsDirty] = createSignal(false);
	const [relationsDirty, setRelationsDirty] = createSignal(false);
	const [isEditingDescription, setIsEditingDescription] = createSignal(false);
	const [descriptionDirty, setDescriptionDirty] = createSignal(false);
	const [pendingSelection, setPendingSelection] = createSignal<{
		run: () => void;
		onCancel?: () => void;
		clearDirty: boolean;
	} | null>(null);
	const regionDirty = () =>
		Boolean(workspace?.dirty() || workspace?.boxDirty());
	const hasUnsavedChanges = () =>
		regionDirty() || descriptionDirty() || tagsDirty() || relationsDirty();
	if (workspace) {
		onSettled(() =>
			workspace.registerConfirmation((run, onCancel, options) => {
				if (hasUnsavedChanges()) {
					setPendingSelection({
						run,
						onCancel,
						clearDirty: options?.clearDirty ?? true,
					});
				} else {
					run();
				}
			}),
		);
	}
	const navigationBlocker = useBlocker({
		shouldBlockFn: hasUnsavedChanges,
		enableBeforeUnload: hasUnsavedChanges,
		withResolver: true,
	});
	const [allowBlockedNavigation, setAllowBlockedNavigation] =
		createSignal(false);

	const relationGroups = [
		{
			title: t("labels.projects"),
			items: () => props.projects,
			preserveCase: false,
		},
		{
			title: t("labels.ips"),
			items: () => props.media.ips,
			preserveCase: true,
		},
		{
			title: t("labels.characters"),
			items: () => props.media.characters,
			preserveCase: false,
		},
	];

	const positiveTags = createMemo(() =>
		tags().filter((tag) => tag.type === "positive"),
	);

	const negativeTags = createMemo(() =>
		tags().filter((tag) => tag.type === "negative"),
	);

	const record = useContext(GenerationRecordContext);
	const genInfo = createMemo(() => props.media.generationInfo);
	const embedded = () =>
		Boolean(
			genInfo()?.prompt ||
			genInfo()?.negativePrompt ||
			genInfo()?.modelName ||
			(genInfo()?.seed ?? -1) >= 0 ||
			(genInfo()?.workflow && JSON.stringify(genInfo()?.workflow) !== "{}"),
		);

	const showingRegions = () => workspace?.activeTab() === "regions";
	const metadataSupport = {
		get allProjects() {
			return props.allProjects;
		},
		get allIps() {
			return props.allIps;
		},
		get allCharacters() {
			return props.allCharacters;
		},
		get isProjectsLoading() {
			return props.isProjectsLoading;
		},
		get isAllIpsLoading() {
			return props.isAllIpsLoading;
		},
		get isAllCharactersLoading() {
			return props.isAllCharactersLoading;
		},
		get onProjectCreate() {
			return props.onProjectCreate;
		},
		get onIpCreate() {
			return props.onIpCreate;
		},
		get onCharacterCreate() {
			return props.onCharacterCreate;
		},
		get tagDictionaryLookup() {
			return props.tagDictionaryLookup;
		},
		get onSearchTag() {
			return props.onSearchTag;
		},
	};
	return (
		<MediaDetailInspector>
			<Show
				when={!showingRegions()}
				fallback={
					<div class="space-y-4">
						<Show
							when={workspace?.activeId()}
							keyed
							fallback={
								<div class="space-y-2">
									<h2 class="font-semibold text-sm">{t("regions.title")}</h2>
									<p class="text-sm text-muted-foreground">
										{t("regions.selectToInspect")}
									</p>
								</div>
							}
						>
							{(id) => (
								<Show when={workspace?.activeRegion()}>
									{(row) => (
										<RegionMetadataEditor
											api={workspace?.runtime.client.ai}
											busy={Boolean(workspace?.busy() || workspace?.mutating())}
											onDirty={(value) => {
												workspace?.setDirty(value);
											}}
											row={row()}
											metadataSupport={metadataSupport}
											change={(input) => {
												if ("id" in input && input.id === id) {
													void workspace?.changeRegion(input);
												}
											}}
											mutate={async (input) => {
												if ("id" in input && input.id === id && workspace) {
													await workspace.mutateRegion(input);
												}
											}}
										/>
									)}
								</Show>
							)}
						</Show>
						<Show when={workspace?.error()}>
							<p role="alert" class="text-sm text-destructive">
								{workspace?.error()}
							</p>
						</Show>
					</div>
				}
			>
				<MediaPositiveTagsSection
					tags={positiveTags()}
					onSearchTag={props.onSearchTag}
					wikiLookup={props.tagDictionaryLookup?.dictionaryDetail}
					action={
						<MediaTagEditor
							tags={positiveTags()}
							dictionary={props.tagDictionaryLookup}
							disabled={isPlaceholder()}
							shortcutFocus={!showingRegions()}
							open={editingTags()}
							onOpenChange={setEditingTags}
							onDirtyChange={setTagsDirty}
							onSave={props.onPositiveTagsUpdate}
							onUpdated={props.onUpdate}
						/>
					}
				/>

				<Show when={negativeTags().length > 0}>
					<div class="space-y-2">
						<h2 class="font-semibold text-sm">
							{t("configScreen.negativeTags")}
						</h2>
						<div class="flex flex-wrap gap-2">
							<For each={negativeTags()}>
								{(tag) => (
									<MediaTagBadge
										onSearch={
											props.onSearchTag
												? () => props.onSearchTag?.(tag.name)
												: undefined
										}
										title={t("mediaSidebar.sourceValue", {
											value0: String(tag.source),
										})}
										variant="secondary"
										name={tag.name}
										wikiLookup={props.tagDictionaryLookup?.dictionaryDetail}
									/>
								)}
							</For>
						</div>
					</div>
				</Show>

				<MediaDescriptionSection
					description={props.media.description}
					disabled={isPlaceholder()}
					editing={isEditingDescription()}
					onEditingChange={setIsEditingDescription}
					onDirtyChange={setDescriptionDirty}
					onSave={async (description) => {
						await props.onDescriptionUpdate(description);
						props.onUpdate?.();
					}}
				/>

				<MediaActivityControls media={props.media} api={props.activityApi} />

				<Show when={props.media.urls?.length > 0}>
					<div class="space-y-2">
						<h2 class="font-semibold text-sm">
							{t("mediaSidebar.sourceURLs")}
						</h2>
						<ul class="space-y-1">
							<For each={props.media.urls}>
								{(url) => (
									<li>
										<a
											class="block break-all text-primary text-sm hover:underline"
											href={url.url}
											rel="noopener noreferrer"
											target="_blank"
										>
											{url.url}
										</a>
									</li>
								)}
							</For>
						</ul>
					</div>
				</Show>

				<Show when={props.media.authors?.length > 0}>
					<MediaAuthorsSection>
						<For each={props.media.authors}>
							{(author) => (
								<MediaAuthorRow
									name={author.name}
									accountId={
										!author.accounts?.length ? author.accountId : undefined
									}
								>
									<For each={author.accounts ?? []}>
										{(account) => (
											<p class="break-words text-xs text-muted-foreground">
												{account.platform ?? t("status.unknown")}:{" "}
												{account.displayName ?? author.name} (
												{account.accountId})
											</p>
										)}
									</For>
								</MediaAuthorRow>
							)}
						</For>
					</MediaAuthorsSection>
				</Show>

				<MediaRelationsSection
					groups={relationGroups}
					action={
						<RelationsEditor
							disabled={
								isPlaceholder() ||
								props.isProjectsLoading ||
								props.isAllIpsLoading ||
								props.isAllCharactersLoading ||
								props.isUpdating?.()
							}
							onDirtyChange={setRelationsDirty}
							onUpdate={props.onUpdate}
							groups={{
								projects: {
									title: t("labels.projects"),
									items: props.projects,
									available: props.allProjects,
									add: props.onProjectAdd,
									remove: props.onProjectRemove,
									create: props.onProjectCreate,
								},
								ips: {
									title: t("labels.ips"),
									items: props.media.ips,
									available: props.allIps,
									add: props.onIpAdd,
									remove: props.onIpRemove,
									create: props.onIpCreate,
								},
								characters: {
									title: t("labels.characters"),
									items: props.media.characters,
									available: props.allCharacters,
									add: props.onCharacterAdd,
									remove: props.onCharacterRemove,
									create: props.onCharacterCreate,
								},
							}}
						/>
					}
				/>

				<Show when={record?.available() || embedded()}>
					<div class="space-y-2">
						<Collapsible.Root>
							<Collapsible.Trigger class="flex min-h-11 w-full items-center justify-between font-semibold text-sm @[50rem]/detail:min-h-9">
								{t("mediaSidebar.generationInfo")}
								<ChevronDown
									class="motion-safe:transition-transform data-[open]:rotate-180"
									size={14}
								/>
							</Collapsible.Trigger>
							<Collapsible.Content class="space-y-2 text-sm">
								{record?.render()}
								<Show when={embedded()}>
									<h4 class="font-medium">{t("generation.embedded")}</h4>
									<Show when={genInfo()?.modelName}>
										<p class="break-all">
											{t("generation.model")} · {genInfo()?.modelName}
										</p>
									</Show>
									<Show when={(genInfo()?.seed ?? -1) >= 0}>
										<p>
											{t("generation.seed")} · {genInfo()?.seed}
										</p>
									</Show>
									<Show when={genInfo()?.prompt}>
										<div>
											<div class="mb-1 flex items-center justify-between">
												<span class="font-medium text-muted-foreground">
													{t("mediaSidebar.prompt")}
												</span>
												<ClipboardCopy text={genInfo()?.prompt ?? ""} />
											</div>
											<p class="max-h-32 overflow-y-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs">
												{genInfo()?.prompt}
											</p>
										</div>
									</Show>
									<Show when={genInfo()?.negativePrompt}>
										<div>
											<div class="mb-1 flex items-center justify-between">
												<span class="font-medium text-muted-foreground">
													{t("mediaSidebar.negativePrompt")}
												</span>
												<ClipboardCopy text={genInfo()?.negativePrompt ?? ""} />
											</div>
											<p class="max-h-32 overflow-y-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs">
												{genInfo()?.negativePrompt}
											</p>
										</div>
									</Show>
									<Show
										when={
											Boolean(genInfo()?.workflow) &&
											JSON.stringify(genInfo()?.workflow) !== "{}"
										}
									>
										<div>
											<div class="mb-1 flex items-center justify-between">
												<span class="font-medium text-muted-foreground">
													{t("mediaSidebar.workflow")}
												</span>
												<ClipboardCopy
													text={
														genInfo()?.workflow
															? JSON.stringify(genInfo()?.workflow)
															: ""
													}
												/>
											</div>
											<pre class="max-h-32 overflow-y-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs">
												{JSON.stringify(genInfo()?.workflow, null, 2)}
											</pre>
										</div>
									</Show>
								</Show>
							</Collapsible.Content>
						</Collapsible.Root>
					</div>
				</Show>

				<MediaFileInformation
					title={t("mediaSidebar.fileInformation")}
					rows={[
						[
							t("mediaSidebar.originalDate"),
							formatMetadataDate(props.media.createdAt, getLocale()),
						],
						[
							t("mediaSidebar.registered"),
							formatMetadataDate(props.media.indexedAt, getLocale()),
						],
						[
							t("collectionInspector.resolution"),
							props.media.width && props.media.height
								? `${props.media.width} × ${props.media.height}`
								: "—",
						],
						[
							t("sortOptions.fileSize"),
							props.media.fileSize ? formatBytes(props.media.fileSize) : "—",
						],
						[
							t("proSearchBuilder.filePath"),
							<span class="wrap-anywhere text-xs">{props.media.filePath}</span>,
						],
					]}
				/>
			</Show>

			<AlertDialog
				onOpenChange={(open) => {
					const resolver = navigationBlocker();
					if (!open) {
						const pending = pendingSelection();
						if (pending) {
							setPendingSelection(null);
							pending.onCancel?.();
						}
					}
					if (!open && resolver.status === "blocked") {
						if (allowBlockedNavigation()) {
							setAllowBlockedNavigation(false);
							return;
						}
						resolver.reset?.();
					}
				}}
				open={!!pendingSelection() || navigationBlocker().status === "blocked"}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{t("configScreen.unsavedChanges")}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{t(
								regionDirty()
									? "regions.discard"
									: tagsDirty()
										? "mediaTagEditor.leaveWithoutSaving"
										: relationsDirty()
											? "relationsEditor.yourRelationChangesHaveNotBeenSaved"
											: "mediaSidebar.youHaveUnsavedChangesToThisDescriptionLeaveWithout",
							)}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel
							onClick={() => {
								const pending = pendingSelection();
								setPendingSelection(null);
								pending?.onCancel?.();
								navigationBlocker().reset?.();
							}}
						>
							{t("mediaSidebar.stay")}
						</AlertDialogCancel>
						<AlertDialogAction
							onClick={() => {
								const resolver = navigationBlocker();
								const pending = pendingSelection();
								if (pending) {
									setPendingSelection(null);
									if (pending.clearDirty) {
										setIsEditingDescription(false);
										setDescriptionDirty(false);
										setEditingTags(false);
										setTagsDirty(false);
										setRelationsDirty(false);
										workspace?.setDirty(false);
									}
									pending.run();
									return;
								}
								if (resolver.status !== "blocked") return;
								setIsEditingDescription(false);
								setDescriptionDirty(false);
								setEditingTags(false);
								setAllowBlockedNavigation(true);
								resolver.proceed?.();
							}}
						>
							{t("mediaSidebar.leave")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</MediaDetailInspector>
	);
}
