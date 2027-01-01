import { ReactiveSet } from "@solid-primitives/set";
import { cn } from "../utils/cn";
import { createRequest } from "../utils/create-request";
import { getLocale, t } from "@solid-imager/i18n";
import { danbooruMediaUrlSchema } from "@solid-imager/core/danbooru";
import { pixivImageUrlSchema } from "@solid-imager/core/external-viewer";
import { getErrorMessage } from "@solid-imager/core/utils";
import { type } from "arktype";
import {
	createEffect,
	createMemo,
	createSignal,
	createUniqueId,
	For,
	Show,
	untrack,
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
import { EmptyState, ErrorState } from "../primitives/async-state";
import { FormError } from "../primitives/form-message";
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
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "../primitives/dialog";
import { sourceTypeLabel } from "../shared/display-labels";
import {
	danbooruThumbnailHref,
	pixivImageHref,
} from "../external-viewer/post-media";
import {
	getPendingImportPrimaryAuthor,
	getPreferredImportSourceId,
} from "./import-inbox-helpers";
import type {
	DanbooruImportPreview,
	ImportReviewModalProps,
	PendingImportJob,
	PixivImportPreview,
} from "./import-review-modal.types";
import {
	getRememberedImportSourceId,
	isImportSourceRemembered,
	setImportSourcePreference,
} from "./import-source-preference";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "../primitives/select";
import { LoadingRegion, MediaGridSkeleton } from "../primitives/skeleton";
import { toast } from "../primitives/toast";
import { VideoPlayer } from "../media/video-player";
import { Maximize2 } from "../workspace/icons";

type ImportSourceOption = {
	id: string;
	label: string;
};

function getPreviewUrl(url?: string): string {
	if (!url) {
		return "";
	}

	try {
		const urlObject = new URL(url);
		if (
			urlObject.hostname === "pbs.twimg.com" &&
			urlObject.searchParams.get("name") === "orig"
		) {
			urlObject.searchParams.set("name", "small");
			return urlObject.toString();
		}
	} catch {
		// Ignore invalid URLs and use the original string.
	}

	return url;
}

function pixivAnimationId(item: PendingImportJob["item"]): number | undefined {
	if (!item.ugoira || !item.targetUrl) return;
	const url = URL.parse(item.targetUrl);
	if (
		url?.origin !== "https://i.pximg.net" ||
		url.username ||
		url.password ||
		!url.pathname.startsWith("/img-zip-ugoira/")
	)
		return;
	const match = url.pathname.match(
		/\/(\d+)(?:-[a-z0-9]+)?_ugoira\d+x\d+\.zip$/i,
	);
	const id = Number(match?.[1]);
	if (Number.isSafeInteger(id) && id > 0) return id;
}

function danbooruPostId(item: PendingImportJob["item"]): number | undefined {
	for (const source of item.sourceUrls ?? []) {
		const url = URL.parse(source);
		if (
			url?.origin !== "https://danbooru.donmai.us" ||
			url.username ||
			url.password
		)
			continue;
		const id = Number(url.pathname.match(/^\/posts\/(\d+)\/?$/)?.[1]);
		if (Number.isSafeInteger(id) && id > 0) return id;
	}
}

function parseDanbooruMediaUrl(value: unknown): string | undefined {
	const parsed = danbooruMediaUrlSchema(value);
	return parsed instanceof type.errors ? undefined : parsed;
}

function parsePixivImageUrl(value: unknown): string | undefined {
	const parsed = pixivImageUrlSchema(value);
	return parsed instanceof type.errors ? undefined : parsed;
}

function danbooruPosterUrl(value?: string | null): string | undefined {
	const url = parseDanbooruMediaUrl(value);
	if (url && /\.(?:jpe?g|png|webp)$/i.test(new URL(url).pathname)) return url;
}

function ImportPreviewImage(props: { src?: string; expanded?: boolean }) {
	const [failedSrc, setFailedSrc] = createSignal<string | null>();
	return (
		<div
			class={cn("overflow-hidden rounded-md bg-muted", {
				"aspect-landscape": !props.expanded,
			})}
		>
			<Show
				when={props.src !== failedSrc() && props.src}
				fallback={
					<div class="flex h-full min-h-thumbnail-preview items-center justify-center px-2 text-muted-foreground text-xs">
						{t("importReviewModal.noPreview")}
					</div>
				}
			>
				{(src) => (
					<img
						alt={props.expanded ? t("importReviewModal.importPreview") : ""}
						class={cn("block w-full", {
							"max-h-dialog-screen-compact object-contain": props.expanded,
							"h-full object-cover": !props.expanded,
						})}
						loading={props.expanded ? "eager" : "lazy"}
						onError={(event) =>
							setFailedSrc(event.currentTarget.getAttribute("src"))
						}
						src={src()}
					/>
				)}
			</Show>
		</div>
	);
}

function ImportReviewCard(props: {
	item: PendingImportJob["item"];
	danbooruPreview?: DanbooruImportPreview;
	pixivPreview?: PixivImportPreview;
	checked: boolean;
	disabled: boolean;
	onToggle: () => void;
}) {
	const titleId = createUniqueId();
	const title = () =>
		props.item.description ||
		props.item.fileName ||
		props.item.targetUrl ||
		t("importReviewModal.untitledImport");
	const author = () => getPendingImportPrimaryAuthor(props.item);
	const projects = createMemo(() => {
		const names = props.item.projects?.map((project) => project.name);
		return names?.length
			? new Intl.ListFormat(getLocale()).format(names)
			: undefined;
	});
	const original = createMemo(() => parsePixivImageUrl(props.item.targetUrl));
	const preview = createMemo(() => parsePixivImageUrl(props.item.previewUrl));
	const animationId = createMemo(() => pixivAnimationId(props.item));
	const { data: legacyPoster } = createRequest(
		() => props.pixivPreview && !preview() && animationId(),
		async (id) => {
			const url = await props.pixivPreview
				?.loadPoster(id)
				.catch(() => undefined);
			return parsePixivImageUrl(url);
		},
	);
	const danbooruTarget = createMemo(() =>
		parseDanbooruMediaUrl(props.item.targetUrl),
	);
	const danbooruVideo = createMemo(() => {
		const url = danbooruTarget();
		if (url && /\.(?:mp4|webm)$/i.test(new URL(url).pathname)) return url;
	});
	const danbooruPoster = createMemo(() =>
		danbooruPosterUrl(props.item.previewUrl),
	);
	const { data: legacyDanbooruPoster } = createRequest(
		() => {
			const url = danbooruVideo();
			const id =
				url && !danbooruPoster() && props.danbooruPreview
					? danbooruPostId(props.item)
					: undefined;
			return id && url ? { id, url } : undefined;
		},
		async ({ id, url }) => {
			const post = await props.danbooruPreview
				?.loadPost(id)
				.catch(() => undefined);
			if (post?.fileUrl === url) return danbooruPosterUrl(post.previewUrl);
		},
	);
	function imageSource(expanded: boolean) {
		const base = props.pixivPreview?.apiBase();
		const target = original();
		if (base && target)
			return pixivImageHref(base, expanded ? target : (preview() ?? target));
		if (animationId()) {
			const poster = preview() ?? legacyPoster();
			return base && poster ? pixivImageHref(base, poster) : undefined;
		}
		if (!expanded && danbooruTarget()) {
			const poster = danbooruPoster() ?? legacyDanbooruPoster();
			const danbooruBase = props.danbooruPreview?.apiBase();
			if (poster)
				return danbooruBase
					? danbooruThumbnailHref(danbooruBase, poster)
					: poster;
			if (danbooruVideo()) return;
		}
		return expanded
			? props.item.targetUrl
			: getPreviewUrl(props.item.previewUrl ?? props.item.targetUrl);
	}

	return (
		<div
			class={cn(
				"flex min-w-0 flex-col rounded-lg border border-border bg-card transition-colors",
				{ "border-primary bg-accent": props.checked },
			)}
		>
			<Checkbox
				checked={props.checked}
				class="relative min-w-0 flex-1 rounded-t-lg focus-within:ring-2 focus-within:ring-ring hover:bg-accent/50"
				disabled={props.disabled}
				onChange={props.onToggle}
			>
				<CheckboxControl class="absolute top-3 right-3 z-10 size-5 border-input bg-background" />
				<CheckboxLabel class="block h-full cursor-pointer p-2">
					<ImportPreviewImage src={imageSource(false)} />
					<p
						class="mt-2 line-clamp-3 wrap-anywhere font-medium text-sm"
						id={titleId}
					>
						{title()}
					</p>
					<p class="truncate text-muted-foreground text-xs">{author()}</p>
					<Show when={projects()}>
						{(names) => (
							<dl class="mt-1 flex min-w-0 gap-1 text-xs">
								<dt class="shrink-0 text-muted-foreground">
									{t("labels.projects")}
								</dt>
								<dd class="truncate">{names()}</dd>
							</dl>
						)}
					</Show>
				</CheckboxLabel>
			</Checkbox>
			<Dialog>
				<DialogTrigger
					aria-describedby={titleId}
					as={Button}
					class="min-h-11 w-full rounded-t-none border-border border-t"
					disabled={props.disabled}
					size="sm"
					variant="ghost"
				>
					<Maximize2 aria-hidden="true" size={14} />
					{t("importReviewModal.preview")}
				</DialogTrigger>
				<DialogContent class="workspace-theme block max-w-dialog-xl gap-0 p-0 [&>button]:top-1 [&>button]:right-1 [&>button]:z-20 [&>button]:grid [&>button]:size-11 [&>button]:place-items-center">
					<DialogHeader class="flex min-h-14 items-center border-border border-b px-4 py-3 pr-14 text-left">
						<DialogTitle>{t("importReviewModal.importPreview")}</DialogTitle>
					</DialogHeader>
					<div class="space-y-3 px-3 py-4 sm:px-5">
						<div class="space-y-1">
							<p class="wrap-anywhere whitespace-pre-wrap font-medium text-sm">
								{title()}
							</p>
							<Show
								when={props.item.fileName && props.item.fileName !== title()}
							>
								<p class="wrap-anywhere text-muted-foreground text-sm">
									{props.item.fileName}
								</p>
							</Show>
							<Show when={props.item.authors?.[0]?.name}>
								{(name) => (
									<p class="wrap-anywhere text-muted-foreground text-sm">
										{name()}
									</p>
								)}
							</Show>
							<Show when={projects()}>
								{(names) => (
									<dl class="text-sm">
										<dt class="text-muted-foreground">
											{t("labels.projects")}
										</dt>
										<dd class="wrap-anywhere">{names()}</dd>
									</dl>
								)}
							</Show>
						</div>
						<Show
							when={danbooruVideo()}
							fallback={<ImportPreviewImage expanded src={imageSource(true)} />}
						>
							{(url) => (
								<div class="aspect-video max-h-dialog-screen-compact overflow-hidden rounded-md bg-muted">
									<VideoPlayer fileName={title()} src={url()} />
								</div>
							)}
						</Show>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
}

export function ImportReviewModal(props: ImportReviewModalProps) {
	const selectedJobIds = new ReactiveSet<string>();
	const [sourceField, setSourceField] = createSignal<HTMLDivElement>();
	const [rememberSource, setRememberSource] = createSignal(
		isImportSourceRemembered(),
	);
	const [isDeleteDialogOpen, setIsDeleteDialogOpen] = createSignal(false);
	const [isDiscardDialogOpen, setIsDiscardDialogOpen] = createSignal(false);
	const [isDirty, setIsDirty] = createSignal(false);
	const [activeAction, setActiveAction] = createSignal<
		"import" | "delete" | null
	>(null);
	const [openGeneration, setOpenGeneration] = createSignal<number>();
	let openCount = 0;

	const pendingJobs = createRequest(openGeneration, () => props.listPending());
	const sources = createRequest(openGeneration, () => props.listSources());
	const sourcesFailed = () => Boolean(sources.error());
	const jobsFailed = () => Boolean(pendingJobs.error());
	const currentJobs = () => (jobsFailed() ? undefined : pendingJobs.data());
	const localSources = createMemo(() => {
		if (sourcesFailed()) return [];
		return (sources.data() ?? []).filter(
			(source): source is typeof source & { id: string } =>
				source.type === "local" && !!source.id,
		);
	});
	const sourceSelectionDisabled = () =>
		sources.loading() || !localSources().length || activeAction() !== null;

	createEffect(
		() => props.isOpen,
		(isOpen) => {
			if (!isOpen) return;
			setIsDirty(false);
			setIsDiscardDialogOpen(false);
			setOpenGeneration(++openCount);
		},
	);

	createEffect(
		() => currentJobs()?.map((job) => job.id),
		(jobIds) => {
			selectedJobIds.clear();
			for (const id of jobIds ?? []) selectedJobIds.add(id);
		},
	);

	const [chosenSource, setChosenSource] = createSignal<{
		id: string;
		sources: ReturnType<typeof localSources>;
		generation: number | undefined;
	}>();
	const preferredSource = createMemo(() => {
		const sourceList = localSources();
		if (!props.isOpen || sourceList.length === 0) return;
		const remember = untrack(rememberSource);
		const remembered = remember
			? getRememberedImportSourceId(sourceList)
			: null;
		return {
			id: remembered ?? getPreferredImportSourceId(sourceList),
			persist: remember && remembered === null,
		};
	});
	const selectedSourceId = () => {
		const choice = chosenSource();
		return choice &&
			choice.sources === localSources() &&
			choice.generation === openGeneration()
			? choice.id
			: (preferredSource()?.id ?? "");
	};
	createEffect(preferredSource, (source) => {
		if (source?.persist) setImportSourcePreference(true, source.id);
	});

	const toggleSelection = (id: string) => {
		if (!selectedJobIds.delete(id)) selectedJobIds.add(id);
		setIsDirty(true);
	};
	const selectAll = () => {
		const jobs = currentJobs() ?? [];
		if (jobs.length === 0 || selectedJobIds.size === jobs.length) return;
		selectedJobIds.clear();
		for (const job of jobs) selectedJobIds.add(job.id);
		setIsDirty(true);
	};
	const clearSelection = () => {
		if (selectedJobIds.size === 0) return;
		selectedJobIds.clear();
		setIsDirty(true);
	};
	const requestClose = () => {
		if (activeAction() !== null) return;
		if (isDirty()) {
			setIsDiscardDialogOpen(true);
			return;
		}
		props.onClose();
	};
	const discardAndClose = () => {
		setIsDirty(false);
		setIsDiscardDialogOpen(false);
		props.onClose();
	};

	const handleProcess = async () => {
		if (activeAction() !== null) return;
		const jobIds = Array.from(selectedJobIds);
		const sourceId = selectedSourceOption()?.id;
		if (!jobIds.length || !sourceId) {
			return;
		}

		try {
			setActiveAction("import");
			await props.processPending(jobIds, sourceId);
			setIsDirty(false);
			props.onImportCompleted();
			props.onClose();
		} catch (error) {
			toast.error(
				t("importReviewModal.failedToProcessImportsValue", {
					value0: String(getErrorMessage(error)),
				}),
			);
		} finally {
			setActiveAction(null);
		}
	};

	const handleRememberSourceChange = (remember: boolean) => {
		setRememberSource(remember);
		setImportSourcePreference(
			remember,
			remember ? selectedSourceId() : undefined,
		);
	};

	const sourceOptions = (): ImportSourceOption[] =>
		localSources().map((source) => ({
			id: source.id,
			label: `${source.name} · ${sourceTypeLabel(source.type)}`,
		}));
	const selectedSourceOption = () =>
		sourceOptions().find((option) => option.id === selectedSourceId()) ?? null;

	const confirmDelete = async () => {
		if (activeAction() !== null) return;
		try {
			setActiveAction("delete");
			await props.cancelPending(Array.from(selectedJobIds));
			await pendingJobs.refetch();
			selectedJobIds.clear();
			setIsDirty(false);
			setIsDeleteDialogOpen(false);
			props.onImportCompleted();
			toast.success(t("importReviewModal.requestsDeleted"));
		} catch (error) {
			toast.error(
				t("importReviewModal.failedToCancelImportsValue", {
					value0: String(getErrorMessage(error)),
				}),
			);
		} finally {
			setActiveAction(null);
		}
	};

	return (
		<>
			<Dialog
				onOpenChange={(open) => {
					if (!open) {
						requestClose();
					}
				}}
				open={props.isOpen}
			>
				<DialogContent
					class="workspace-theme flex max-h-dialog-fit max-w-5xl flex-col gap-0 overflow-hidden p-0 [&>button]:top-2 [&>button]:right-2 [&>button]:z-20 [&>button]:grid [&>button]:size-11 [&>button]:place-items-center"
					closeDisabled={activeAction() !== null}
				>
					<DialogHeader class="border-b px-5 py-4 pr-14 text-left">
						<DialogTitle>{t("navigation.importInbox")}</DialogTitle>
						<DialogDescription>
							{t(
								"importReviewModal.reviewDownloadedMediaChooseASourceThenImportThe",
							)}
						</DialogDescription>
					</DialogHeader>

					<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
						<div class="flex flex-col gap-3 border-border border-b bg-muted px-5 py-3 sm:flex-row sm:items-end sm:justify-between">
							<div class="grid min-w-0 gap-2 sm:w-80" ref={setSourceField}>
								<Select<ImportSourceOption>
									class="grid gap-1"
									disabled={sourceSelectionDisabled()}
									disallowEmptySelection
									itemComponent={(itemProps) => (
										<SelectItem item={itemProps.item}>
											{itemProps.item.rawValue.label}
										</SelectItem>
									)}
									onChange={(option) => {
										if (!option) return;
										setChosenSource({
											id: option.id,
											sources: localSources(),
											generation: openGeneration(),
										});
										if (rememberSource()) {
											setImportSourcePreference(true, option.id);
										}
										setIsDirty(true);
									}}
									options={sourceOptions()}
									optionTextValue="label"
									optionValue="id"
									placeholder={t("actions.selectSource")}
									value={selectedSourceOption()}
								>
									<SelectLabel>
										{t("importReviewModal.targetSource")}
									</SelectLabel>
									<SelectTrigger class="w-full bg-background">
										<SelectValue<ImportSourceOption>>
											{(state) => state.selectedOption()?.label ?? ""}
										</SelectValue>
									</SelectTrigger>
									<SelectContent
										class="max-h-popover-fit-available"
										portalMount={sourceField()}
									/>
								</Select>
								<FormError
									message={
										sourcesFailed()
											? t("importReviewModal.failedToLoadSources")
											: undefined
									}
									action={
										<Button
											class="mt-2 min-h-11 px-2 text-xs sm:min-h-8"
											onClick={() =>
												void sources.refetch().catch(() => undefined)
											}
											size="sm"
											type="button"
											variant="outline"
										>
											{t("actions.retry")}
										</Button>
									}
								/>
								<Show
									when={
										!sources.loading() &&
										!sourcesFailed() &&
										localSources().length === 0
									}
								>
									<output class="block text-muted-foreground text-xs">
										{t("importReviewModal.noLocalSourcesAvailable")}
									</output>
								</Show>
								<Checkbox
									checked={rememberSource()}
									class="flex items-center gap-2"
									disabled={sourceSelectionDisabled()}
									onChange={handleRememberSourceChange}
								>
									<CheckboxControl />
									<CheckboxLabel class="cursor-pointer font-normal text-muted-foreground text-sm">
										{t("importReviewModal.rememberThisSource")}
									</CheckboxLabel>
								</Checkbox>
							</div>
							<div class="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
								<div class="text-muted-foreground text-sm" aria-live="polite">
									{t("importReviewModal.valueOfValueValueSelected", {
										value0: String(selectedJobIds.size),
										value1: String(currentJobs()?.length ?? 0),
									})}
								</div>
								<div class="flex items-center gap-1">
									<Button
										class="min-h-11 px-2 text-xs sm:min-h-8"
										disabled={
											activeAction() !== null ||
											(currentJobs()?.length ?? 0) === 0 ||
											selectedJobIds.size === (currentJobs()?.length ?? 0)
										}
										onClick={selectAll}
										size="sm"
										variant="ghost"
									>
										{t("importReviewModal.selectAll")}
									</Button>
									<Button
										class="min-h-11 px-2 text-xs sm:min-h-8"
										disabled={
											activeAction() !== null || selectedJobIds.size === 0
										}
										onClick={clearSelection}
										size="sm"
										variant="ghost"
									>
										{t("actions.clear")}
									</Button>
								</div>
							</div>
						</div>

						<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-5">
							<Show when={pendingJobs.loading()}>
								<LoadingRegion
									label={t("importReviewModal.loadingImportInbox")}
								>
									<MediaGridSkeleton
										class="grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4"
										count={8}
									/>
								</LoadingRegion>
							</Show>
							<Show
								when={
									!pendingJobs.loading() && (currentJobs()?.length ?? 0) > 0
								}
							>
								<div class="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4">
									<For each={currentJobs()}>
										{(job) => (
											<ImportReviewCard
												checked={selectedJobIds.has(job.id)}
												danbooruPreview={props.danbooruPreview}
												disabled={activeAction() !== null}
												item={job.item}
												pixivPreview={props.pixivPreview}
												onToggle={() => toggleSelection(job.id)}
											/>
										)}
									</For>
								</div>
							</Show>
							<Show when={jobsFailed()}>
								<div class="flex min-h-48 items-center">
									<ErrorState
										class="w-full"
										onRetry={() =>
											void pendingJobs.refetch().catch(() => undefined)
										}
										title={t("importReviewModal.failedToLoadImportInbox")}
									/>
								</div>
							</Show>
							<Show
								when={!pendingJobs.loading() && currentJobs()?.length === 0}
							>
								<div class="flex min-h-48 items-center">
									<EmptyState
										class="w-full"
										description={t(
											"importReviewModal.newBulkUploadRequestsWillAppearHere",
										)}
										title={t("importReviewModal.importInboxIsEmpty")}
									/>
								</div>
							</Show>
						</div>
					</div>

					<DialogFooter class="flex-row border-t px-3 py-3 sm:px-5 [&>button]:w-auto">
						<Button
							class="flex-1 px-2 text-destructive hover:text-destructive sm:mr-auto sm:flex-none sm:px-4"
							disabled={selectedJobIds.size === 0 || activeAction() !== null}
							data-import-action="delete"
							onClick={() => setIsDeleteDialogOpen(true)}
							variant="outline"
						>
							{t("importReviewModal.deleteSelected")}
						</Button>
						<Button
							class="hidden sm:inline-flex"
							disabled={activeAction() !== null}
							onClick={requestClose}
							variant="outline"
						>
							{t("actions.close")}
						</Button>
						<Button
							class="flex-1 px-2 sm:flex-none sm:px-4"
							disabled={
								selectedJobIds.size === 0 ||
								sources.loading() ||
								!selectedSourceOption() ||
								activeAction() !== null
							}
							onClick={() => void handleProcess()}
						>
							{activeAction() === "import"
								? t("importReviewModal.importing")
								: t("importReviewModal.importValue", {
										value0: String(
											selectedJobIds.size
												? t("importReviewModal.value", {
														value0: String(selectedJobIds.size),
													})
												: "",
										),
									})}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			<AlertDialog
				onOpenChange={setIsDiscardDialogOpen}
				open={isDiscardDialogOpen()}
			>
				<AlertDialogContent class="workspace-theme">
					<AlertDialogHeader>
						<AlertDialogTitle>
							{t("importReviewModal.discardSelectedChanges")}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{t(
								"importReviewModal.yourSelectedItemsAndTargetSourceHaveNotBeen",
							)}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>
							{t("importReviewModal.continueReviewing")}
						</AlertDialogCancel>
						<AlertDialogAction onClick={discardAndClose}>
							{t("importReviewModal.discardAndClose")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
			<AlertDialog
				onOpenChange={(open) => {
					if (!open && activeAction() !== "delete") {
						setIsDeleteDialogOpen(false);
					}
				}}
				open={isDeleteDialogOpen()}
			>
				<AlertDialogContent class="workspace-theme">
					<AlertDialogHeader>
						<AlertDialogTitle>
							{t("importReviewModal.areYouSure")}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{t("importReviewModal.thisWillRemoveValueImportRequests", {
								value0: String(selectedJobIds.size),
							})}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={activeAction() === "delete"}>
							{t("actions.cancel")}
						</AlertDialogCancel>
						<AlertDialogAction
							data-import-action="confirm"
							class="bg-destructive text-destructive-foreground hover:bg-destructive/90"
							disabled={activeAction() === "delete"}
							onClick={(event) => {
								event.preventDefault();
								void confirmDelete();
							}}
						>
							{activeAction() === "delete"
								? t("status.deleting")
								: t("actions.delete")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}
