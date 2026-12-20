import { t } from "@solid-imager/i18n";
import type { ViewerTag } from "@solid-imager/core/external-viewer";
import {
	createEffect,
	createMemo,
	createSignal,
	Match,
	onSettled,
	type ParentProps,
	Repeat,
	Show,
	Switch,
} from "solid-js";
import type { JSX } from "@solidjs/web";
import {
	EmptyState,
	ErrorState,
	OfflineState,
	QueryStatus,
} from "../primitives/async-state";
import {
	Breadcrumb,
	BreadcrumbItem,
	BreadcrumbList,
	BreadcrumbSeparator,
} from "../primitives/breadcrumb";
import { ViewerSearchComposer } from "./viewer-search-composer";
import { CollectionHeader } from "../workspace/collection-header";
import { ViewerActionsMenu } from "./actions-menu";
import { ViewerLoadBoundary } from "./load-boundary";
import { LoadingRegion, mediaGridClassName } from "../primitives/skeleton";
import type { ViewerDetailNavigation } from "./detail";
import {
	ViewerResultsGrid,
	type ViewerGridItemDescription,
} from "./results-grid";
import type { createViewerSearch } from "./use-viewer-search";

export type ViewerNavigation = {
	selectedPostId?: number;
	postHref: (id: number) => string;
	onOpenPost: (id: number, replace?: boolean) => void;
	onClosePost: () => void;
};

type ViewerResults = { posts: { id: number }[]; hasNextPage: boolean };

function ViewerScrollArea(
	props: ParentProps<{
		providerName: string;
		onElementChange: (element: HTMLDivElement | undefined) => void;
		onScroll: () => void;
	}>,
) {
	let area!: HTMLDivElement;
	onSettled(() => {
		props.onElementChange(area);
		return () => props.onElementChange(undefined);
	});
	return (
		<div
			class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 scrollbar-stable sm:px-4"
			data-media-scroll={props.providerName}
			ref={(element) => {
				area = element;
			}}
			onScroll={() => props.onScroll()}
		>
			{props.children}
		</div>
	);
}

export function ViewerWorkspace<T extends ViewerResults>(
	props: ViewerNavigation & {
		providerName: "Danbooru" | "pixiv";
		siteUrl?: string;
		browse: ReturnType<typeof createViewerSearch<T>>;
		suggestTags: (query: string) => Promise<ViewerTag[]>;
		describePost: (post: T["posts"][number]) => ViewerGridItemDescription;
		errorTitle: string;
		emptyTitle: string;
		emptyDescription?: (result: T) => string;
		actions?: JSX.Element;
		toolbarContent?: JSX.Element;
		renderSearchInfo?: (result: T) => JSX.Element;
		renderDetail: (
			navigation: ViewerDetailNavigation,
			openNewCollection: () => void,
		) => JSX.Element;
	},
) {
	const browse = () => props.browse;
	const results = () => browse().results;
	const state = () => browse().state();
	const selectedIndex = createMemo(
		() =>
			state().data?.posts.findIndex(
				(post) => post.id === props.selectedPostId,
			) ?? -1,
	);
	const neighbor = (direction: number) =>
		selectedIndex() < 0
			? undefined
			: state().data?.posts[selectedIndex() + direction]?.id;
	const retry = async () => {
		await results().refetch();
	};
	let collectionTitle: HTMLHeadingElement | undefined;
	const [returnFocusId, setReturnFocusId] = createSignal<number | null>();
	createEffect(
		() => props.selectedPostId,
		(id, previous) => {
			if (id && !previous) setReturnFocusId(id);
		},
	);
	createEffect(
		() => {
			const id = returnFocusId();
			if (
				id === undefined ||
				props.selectedPostId ||
				state().phase === "pending" ||
				browse().restoring()
			)
				return;
			return { id, grid: browse().gridHandle() };
		},
		(target) => {
			if (!target) return;
			const { id, grid } = target;
			let cancelled = false;
			const restoreFocus = async () => {
				const focused = id === null ? false : await grid?.focusPost(id);
				if (cancelled) return;
				if (!focused) collectionTitle?.focus({ preventScroll: true });
				setReturnFocusId(undefined);
			};
			const frame = requestAnimationFrame(() => void restoreFocus());
			return () => {
				cancelled = true;
				cancelAnimationFrame(frame);
			};
		},
	);
	// Keep the next/previous action working when browsing across a loaded page boundary.
	createEffect(
		() => {
			const index = selectedIndex();
			const listing = browse();
			if (index < 0 || listing.restoring() || results().isFetching) return;
			if (
				index === (state().data?.posts.length ?? 0) - 1 &&
				listing.canAutoLoadNext() &&
				!results().isFetchNextPageError
			) {
				return listing.loadMore;
			}
			if (
				index === 0 &&
				listing.canAutoLoadPrevious() &&
				!results().isFetchPreviousPageError
			) {
				return listing.loadPrevious;
			}
		},
		(load) => {
			if (load) void load();
		},
	);
	return (
		<div class="workspace-theme flex h-full min-h-0 min-w-0 flex-col bg-background text-foreground">
			<Show
				when={props.selectedPostId}
				fallback={
					<>
						<CollectionHeader
							heading={
								<Breadcrumb class="min-w-0">
									<BreadcrumbList class="min-w-0 flex-nowrap gap-2 sm:gap-2">
										<BreadcrumbItem class="shrink-0">
											<span class="cursor-default">
												{t("navigation.library")}
											</span>
										</BreadcrumbItem>
										<BreadcrumbSeparator />
										<BreadcrumbItem class="min-w-0">
											<h1
												ref={(element) => {
													collectionTitle = element;
												}}
												tabindex="-1"
												aria-current="page"
												class="min-w-0 truncate font-semibold text-foreground outline-none"
											>
												{props.providerName}
											</h1>
										</BreadcrumbItem>
									</BreadcrumbList>
								</Breadcrumb>
							}
							summary={
								<Show when={state().data}>
									{(data) => (
										<output class="ml-auto shrink-0 text-xs text-muted-foreground">
											{t("workspace.showingValueResults", {
												value0: data().posts.length.toLocaleString(),
											})}
										</output>
									)}
								</Show>
							}
						>
							<ViewerSearchComposer
								actions={
									<>
										{props.actions}
										<Show when={props.siteUrl}>
											{(siteUrl) => <ViewerActionsMenu siteUrl={siteUrl()} />}
										</Show>
									</>
								}
								provider={props.providerName}
								draft={browse().draft()}
								onDraftChange={browse().setDraft}
								onSubmit={browse().submitDraft}
								onSelectTag={browse().selectTag}
								onRemoveTag={browse().removeTag}
								tags={browse().activeTags()}
								suggestTags={props.suggestTags}
							/>
							{props.toolbarContent}
						</CollectionHeader>
						<ViewerScrollArea
							providerName={props.providerName}
							onElementChange={browse().setScrollArea}
							onScroll={browse().handleScroll}
						>
							<QueryStatus
								hideWhenIdle
								fetchState={
									state().data &&
									(results().isFetchingNextPage ||
										results().isFetchingPreviousPage)
										? "idle"
										: state().fetchState
								}
								hasData={!!state().data}
								hasError={results().isRefetchError}
								offlineLabel={t(
									"searchScreen.offlineShowingSavedSearchResults",
								)}
								updatingLabel={t("searchScreen.updatingSearchResults")}
							/>
							<Switch>
								<Match when={state().phase === "pending"}>
									<LoadingRegion label={t("workspace.loadingPosts")}>
										<div aria-hidden="true" class="@container w-full">
											<div class={mediaGridClassName}>
												<Repeat count={32}>
													{() => (
														<div class="relative aspect-landscape w-full overflow-hidden rounded-md bg-muted">
															<div class="h-full w-full -translate-x-full bg-gradient-to-r from-transparent via-background/50 to-transparent motion-safe:animate-shimmer" />
														</div>
													)}
												</Repeat>
											</div>
										</div>
									</LoadingRegion>
								</Match>
								<Match when={state().phase === "offline"}>
									<OfflineState onRetry={retry} />
								</Match>
								<Match when={state().phase === "error"}>
									<ErrorState
										title={props.errorTitle}
										description={results().error?.message}
										onRetry={retry}
									/>
								</Match>
								<Match when={state().data}>
									{(data) => (
										<>
											{props.renderSearchInfo?.(data())}
											<Show when={browse().hasPreviousPage()}>
												<ViewerLoadBoundary
													direction="previous"
													root={browse().scrollArea}
													autoLoad={
														!browse().restoring() &&
														!results().isFetching &&
														browse().canAutoLoadPrevious() &&
														!!browse().gridHandle()
													}
													loading={results().isFetchingPreviousPage}
													failed={results().isFetchPreviousPageError}
													onLoad={browse().loadPrevious}
												/>
											</Show>
											<Show
												when={data().posts.length}
												fallback={
													<Show
														when={
															!browse().hasNextPage() &&
															!browse().hasPreviousPage()
														}
													>
														<EmptyState
															title={props.emptyTitle}
															description={
																props.emptyDescription?.(data()) ??
																t("workspace.changeTheTagsAndSearchAgain")
															}
														/>
													</Show>
												}
											>
												<ViewerResultsGrid<T["posts"][number]>
													posts={data().posts}
													describe={props.describePost}
													onGridReady={browse().setGridHandle}
													postHref={props.postHref}
													onOpenPost={(id) => {
														browse().rememberScroll();
														props.onOpenPost(id);
													}}
												/>
											</Show>
											<Show
												when={browse().hasNextPage()}
												fallback={
													<Show when={data().posts.length}>
														<p class="py-3 text-center text-sm text-muted-foreground">
															{t("workspace.allPostsDisplayed")}
														</p>
													</Show>
												}
											>
												<ViewerLoadBoundary
													direction="next"
													root={browse().scrollArea}
													onlyFillViewport={browse().onlyFillViewport()}
													autoLoad={
														!browse().restoring() &&
														!results().isFetching &&
														browse().canAutoLoadNext() &&
														!!browse().gridHandle()
													}
													loading={results().isFetchingNextPage}
													failed={results().isFetchNextPageError}
													onLoad={browse().loadMore}
												/>
											</Show>
										</>
									)}
								</Match>
							</Switch>
						</ViewerScrollArea>
					</>
				}
			>
				{(id) =>
					props.renderDetail(
						{
							get postId() {
								return id();
							},
							get previousId() {
								return neighbor(-1);
							},
							get nextId() {
								return neighbor(1);
							},
							onNavigate: (postId) => props.onOpenPost(postId, true),
							onBack: props.onClosePost,
						},
						() => {
							setReturnFocusId(null);
							props.onClosePost();
						},
					)
				}
			</Show>
		</div>
	);
}
