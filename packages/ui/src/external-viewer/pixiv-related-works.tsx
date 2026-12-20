import type { PixivRelatedPage } from "@solid-imager/core/external-viewer";
import type { AppContractClient } from "@solid-imager/core/contract";
import { t } from "@solid-imager/i18n";
import {
	type InfiniteQueryObserverOptions,
	useQueryClient,
	onlineManager,
	type InfiniteData,
} from "@tanstack/solid-query";
import {
	createEffect,
	createMemo,
	createSignal,
	Match,
	onCleanup,
	onSettled,
	Repeat,
	Show,
	Switch,
	untrack,
} from "solid-js";
import { Alert, AlertDescription } from "../primitives/alert";
import {
	EmptyState,
	ErrorState,
	OfflineState,
	QueryStatus,
	RetryButton,
} from "../primitives/async-state";
import { Button } from "../primitives/button";
import { toQueryUiState } from "../shared/query-state";
import { LoadingRegion, mediaGridClassName } from "../primitives/skeleton";
import { createSynchronousState } from "../utils/synchronous-state";
import { ViewerResultsGrid } from "./results-grid";
import {
	readPixivRelatedSnapshot,
	writePixivRelatedSnapshot,
	type PixivRelatedSnapshot,
} from "./pixiv-related-history";
import { pixivThumbnailSource } from "./post-media";
import { observeInfiniteQuery } from "../utils/observe-query";

export function PixivRelatedWorks(props: {
	history: Map<string, PixivRelatedSnapshot>;
	postId: number;
	scope: (string | number)[];
	enabled: boolean;
	apiBase: string;
	load: AppContractClient["viewer"]["pixivRelatedPage"];
	postHref: (id: number) => string;
	onOpenPost: (id: number) => void;
}) {
	const key = () => JSON.stringify([props.postId, ...props.scope]);
	const saved = createMemo(() => {
		if (!props.enabled) return;
		const currentKey = key();
		return (
			props.history.get(currentKey) ?? readPixivRelatedSnapshot(currentKey)
		);
	});
	const [isOnline, setOnline] = createSignal(true);
	let restoring = false;
	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	const queryKey = () => [
		"pixiv",
		"related-pages",
		props.postId,
		...props.scope,
	];
	let restored = false;
	let disposed = false;
	let section!: HTMLElement;
	let frame: number | undefined;
	let restoreObserver: ResizeObserver | undefined;
	onCleanup(() => {
		disposed = true;
		if (frame !== undefined) cancelAnimationFrame(frame);
		if (saveTimer !== undefined) clearTimeout(saveTimer);
		restoreObserver?.disconnect();
	});
	function scroller() {
		let element = section.parentElement;
		while (element) {
			if (/(auto|scroll)/.test(getComputedStyle(element).overflowY))
				return element;
			element = element.parentElement;
		}
	}
	function restoreScroll(top: number, restoreKey: string) {
		const restore = () => {
			if (!disposed && key() === restoreKey) {
				const area = scroller();
				if (!area || section.closest("[inert]")) return false;
				area.scrollTop = top;
			}
			restoring = false;
			restoreObserver?.disconnect();
			return true;
		};
		if (restore()) return;
		// A restored grid can mount while its compact detail tab is still inactive.
		restoreObserver = new ResizeObserver(restore);
		restoreObserver.observe(section);
	}
	function remember(entry: ReturnType<typeof historyEntry>, focusId?: number) {
		if (
			!entry ||
			disposed ||
			restoring ||
			(!restored && entry.saved) ||
			!section
		)
			return;
		const snapshot = {
			data: entry.data,
			scrollTop: scroller()?.scrollTop ?? 0,
			focusId,
		};
		props.history.set(entry.key, snapshot);
		writePixivRelatedSnapshot(entry.key, snapshot);
	}
	function open(id: number) {
		remember(historyEntry(), id);
		props.onOpenPost(id);
	}
	onSettled(() => {
		setOnline(onlineManager.isOnline());
		const unsubscribeOnline = onlineManager.subscribe(setOnline);
		const save = (event: Event) => {
			if (event.target !== scroller()) return;
			if (saveTimer !== undefined) clearTimeout(saveTimer);
			saveTimer = setTimeout(() => {
				saveTimer = undefined;
				remember(historyEntry());
			}, 200);
		};
		document.addEventListener("scroll", save, { capture: true, passive: true });
		window.addEventListener("pagehide", rememberPage);
		function rememberPage() {
			remember(historyEntry());
		}
		return () => {
			unsubscribeOnline();
			document.removeEventListener("scroll", save, true);
			window.removeEventListener("pagehide", rememberPage);
		};
	});
	type RelatedOptions = InfiniteQueryObserverOptions<
		PixivRelatedPage,
		Error,
		InfiniteData<PixivRelatedPage, number[] | undefined>,
		(string | number)[],
		number[] | undefined
	>;
	const options = createMemo<RelatedOptions>(() => {
		const postId = props.postId;
		const load = props.load;
		return {
			queryKey: queryKey(),
			initialData: saved()?.data,
			refetchOnMount: false,
			refetchOnWindowFocus: false,
			refetchOnReconnect: false,
			initialPageParam: undefined,
			queryFn: ({ pageParam }) =>
				load({ id: postId, ids: pageParam?.slice(0, 18) }),
			getNextPageParam: (last, pages, param) => {
				const seen = new Set([
					postId,
					...pages.flatMap((page) => page.posts.map((post) => post.id)),
				]);
				const remaining = [
					...new Set(param ? param.slice(18) : last.nextIds),
				].filter((id) => !seen.has(id));
				return remaining.length ? remaining : undefined;
			},
			enabled: props.enabled,
			gcTime: 0,
			staleTime: 30_000,
			retry: false,
		};
	});
	// The surrounding detail must stay interactive while another page is loading.
	const query = observeInfiniteQuery(useQueryClient(), options);
	const fetchStatus = () => (isOnline() ? query().fetchStatus : "paused");
	const cachedData = () => query().data;
	const hasData = () => cachedData() !== undefined;
	const { read: appending, set: setAppending } = createSynchronousState(false);
	const fetchState = () => {
		const status = fetchStatus();
		if (status === "paused") return "paused";
		return appending() || (hasData() && query().isFetching)
			? "background-fetching"
			: "idle";
	};
	const loadMore = async () => {
		if (fetchState() !== "idle") return;
		setAppending(true);
		try {
			await query().fetchNextPage({ cancelRefetch: false });
		} finally {
			setAppending(false);
		}
	};
	const state = () =>
		toQueryUiState({
			data: cachedData(),
			error: query().error,
			status: query().status,
			fetchStatus: fetchStatus(),
		});
	const retry = async () => {
		await query().refetch();
	};
	const historyEntry = createMemo(() => {
		const data = cachedData();
		return data && { key: key(), data, saved: saved() };
	});
	createEffect(historyEntry, (entry) => remember(entry));
	const posts = createMemo(() => {
		const data = cachedData();
		if (!data) return;
		return [
			...new Map(
				data.pages.flatMap((page) => page.posts).map((post) => [post.id, post]),
			).values(),
		];
	});
	return (
		<section
			ref={(element) => {
				section = element;
			}}
			aria-label={t("pixivArtworkDetail.relatedWorks")}
			class="min-w-0 space-y-3 border-border border-t p-3 sm:p-4"
		>
			<h2 class="font-semibold text-base">
				{t("pixivArtworkDetail.relatedWorks")}
			</h2>
			<QueryStatus
				fetchState={fetchState()}
				hasData={hasData()}
				hasError={query().isRefetchError}
				hideWhenIdle
				offlineLabel={t("sourceMediaScreen.offlineShowingSavedData")}
				updatingLabel={t("pixivArtworkDetail.updatingRelated")}
			/>
			<Show when={query().isRefetchError && fetchState() === "idle"}>
				<RetryButton onRetry={retry} />
			</Show>
			<Switch>
				<Match when={state().phase === "offline"}>
					<OfflineState onRetry={retry} />
				</Match>
				<Match when={state().phase === "error"}>
					<ErrorState
						title={t("pixivArtworkDetail.relatedError")}
						onRetry={retry}
					/>
				</Match>
				<Match when={state().phase === "pending"}>
					<LoadingRegion label={t("pixivArtworkDetail.loadingRelated")}>
						<div aria-hidden="true" class="@container w-full">
							<div class={mediaGridClassName}>
								<Repeat count={18}>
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
			</Switch>
			<Show when={posts()}>
				{(items) => (
					<Show
						when={items().length}
						fallback={<EmptyState title={t("pixivArtworkDetail.noRelated")} />}
					>
						<ViewerResultsGrid
							posts={items()}
							postHref={props.postHref}
							onOpenPost={open}
							onGridReady={(grid) => {
								if (!grid || restored) return;
								const entry = untrack(historyEntry);
								const snapshot = entry?.saved;
								if (!snapshot) return;
								const restoreKey = entry.key;
								restored = true;
								restoring = true;
								frame = requestAnimationFrame(() => {
									void (
										snapshot.focusId
											? grid.focusPost(snapshot.focusId)
											: Promise.resolve(false)
									).then(() => {
										if (disposed) return;
										frame = requestAnimationFrame(() =>
											restoreScroll(snapshot.scrollTop, restoreKey),
										);
									});
								});
							}}
							describe={(post) => ({
								title:
									post.title ||
									t("pixivScreen.pixivValue", { value0: String(post.id) }),
								info: post.author,
								thumbnail: pixivThumbnailSource(props.apiBase, post.thumbnail),
								badge:
									post.pageCount > 1
										? t("pixivScreen.imageCount", { count: post.pageCount })
										: undefined,
							})}
						/>
					</Show>
				)}
			</Show>
			<Show when={query().isFetchNextPageError}>
				<Alert variant="destructive">
					<AlertDescription>
						{t("pixivArtworkDetail.relatedError")}
					</AlertDescription>
				</Alert>
			</Show>
			<Show when={query().hasNextPage}>
				<Button
					variant="outline"
					disabled={fetchState() !== "idle"}
					aria-busy={appending() ? "true" : "false"}
					onClick={() => void loadMore()}
				>
					{appending()
						? t("pixivArtworkDetail.loadingRelated")
						: query().isFetchNextPageError
							? t("actions.retry")
							: t("pixivArtworkDetail.moreRelated")}
				</Button>
			</Show>
			<p class="sr-only" aria-live="polite">
				{t("workspace.showingValueResults", {
					value0: String(posts()?.length ?? 0),
				})}
			</p>
		</section>
	);
}
