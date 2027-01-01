import { debounce } from "@solid-primitives/scheduled";
import "@solid-imager/core/ark-config";
import {
	externalSearchPageSchema,
	externalSearchSchema,
	pixivBookmarkFilterSchema,
	pixivFeedSchema,
	viewerProviderSchema,
	type ExternalSearch,
	type PixivBookmarkFilter,
	type ViewerProvider,
} from "@solid-imager/core/external-viewer";
import { isSafeRecord } from "@solid-imager/core/primitives";
import {
	useInfiniteQuery,
	type InfiniteData,
	type InfiniteQueryObserverOptions,
	useQueryClient,
} from "@tanstack/solid-query";
import { type } from "arktype";
import {
	createEffect,
	createMemo,
	createSignal,
	isHydrating,
	onCleanup,
	onSettled,
	untrack,
} from "solid-js";
import { isServer } from "@solidjs/web";
import { toQueryUiState } from "../shared/query-state";
import {
	readUiStorageValue,
	sessionKey,
	UI_STORAGE_KEYS,
} from "../shared/ui-storage";
import { SEARCH_APPLY_DEBOUNCE_MS } from "../workspace/search-composer-utils";
import { observeInfiniteQuery } from "../utils/observe-query";
import type { ViewerGridHandle } from "./results-grid";
import type { ViewerSearchHistoryEntry } from "./viewer-search-history";
import {
	type PixivCollection,
	viewerPagination,
	type ViewerQueryPage,
	viewerSearchKey,
} from "./query-options";

const authorSchema = type({
	id: type("string <= 30").matching(/^[1-9]\d*$/),
	name: "string",
});
const pixivCollectionSchema = pixivFeedSchema.or("'bookmarks'");
const choicesRecordSchema = type({
	"+": "ignore",
	"[string]": "string",
}).narrow(isSafeRecord);
const defaultBookmarkFilter: PixivBookmarkFilter = {
	visibility: "public",
	tag: "",
};
const session = externalSearchSchema.merge({
	"pixivFeed?": pixivCollectionSchema,
	"bookmarkFilter?": pixivBookmarkFilterSchema,
	"author?": authorSchema,
	"provider?": viewerProviderSchema,
	literalPixivTag: "boolean = false",
	draft: "string = ''",
	scrollTop: "number >= 0 = 0",
	choices: choicesRecordSchema.default(() => ({})),
	"scope?": "string",
	"anchor?": {
		index: "0 <= number.integer <= 9007199254740991",
		offset: "number",
	},
	"detailPage?": externalSearchPageSchema,
});
const LEGACY_SESSION_KEY = "solid-imager:external-viewer:search";

function splitSearchTerms(provider: ViewerProvider, value: string): string[] {
	if (provider === "danbooru") {
		// Keep quoted Danbooru metatag values together when displaying chips.
		return value.match(/(?:[^\s"]|"(?:\\.|[^"\\])*(?:"|$))+/g) ?? [];
	}
	return value.match(/\S+/g) ?? [];
}

function readSession(key: string) {
	try {
		const raw = readUiStorageValue(sessionStorage, key);
		const parsed = session(raw === null ? null : JSON.parse(raw));
		if (!(parsed instanceof type.errors)) return parsed;
	} catch {
		/* Optional storage may be unavailable or contain malformed JSON. */
	}
}

export function viewerSessionKey(provider: ViewerProvider) {
	return sessionKey(`${LEGACY_SESSION_KEY}:${provider}`);
}
export function loadViewerSession(provider: ViewerProvider) {
	const key = viewerSessionKey(provider);
	const current = readSession(key);
	if (current?.provider === provider) return current;
	// Legacy keys predate connection identity. Only the web app can adopt them.
	if (sessionKey(LEGACY_SESSION_KEY) !== LEGACY_SESSION_KEY) return;
	const shared = readSession(LEGACY_SESSION_KEY);
	const legacy =
		shared?.provider === provider
			? shared
			: provider === "danbooru"
				? readSession(UI_STORAGE_KEYS.danbooruSearch)
				: undefined;
	if (!legacy || (legacy.provider && legacy.provider !== provider)) return;
	const draft =
		legacy.draft.trim() === legacy.tags
			? ""
			: legacy.tags && legacy.draft.startsWith(legacy.tags + " ")
				? legacy.draft.slice(legacy.tags.length).trimStart()
				: legacy.draft;
	return { ...legacy, provider, draft };
}

type ViewerPage = { posts: { id: number }[]; hasNextPage: boolean };
type Position = { page: number; index: number };
type ScrollAnchor = Position & { offset: number };

export function createViewerSearch<T extends ViewerPage>(
	provider: ViewerProvider,
	run: (
		params: ExternalSearch,
		choices: Record<string, string>,
		literalPixivTag: boolean,
		pixivUserId?: string,
		bookmark?: PixivBookmarkFilter,
		signal?: AbortSignal,
	) => Promise<T>,
	identity?: { scope: () => (string | number)[]; ready: () => boolean },
	selectedPostId?: () => number | undefined,
	onCommitSearch?: (entry: ViewerSearchHistoryEntry) => void,
) {
	const client = useQueryClient();
	const key = viewerSessionKey(provider);
	const initialScope = () => JSON.stringify(identity?.scope() ?? []);
	const [author, setAuthor] = createSignal<typeof authorSchema.infer>();
	const [literalPixivTag, setLiteralPixivTag] = createSignal(false);
	const [pixivFeed, setPixivFeed] = createSignal<PixivCollection>("daily");
	const [bookmarkFilter, setBookmarkFilter] = createSignal(
		defaultBookmarkFilter,
	);
	const showingBookmarks = () =>
		pixivFeed() === "bookmarks" && !tags() && !author();
	const [tags, setTags] = createSignal("");
	const [draft, setDraft] = createSignal("");
	const [pendingTags, setPendingTags] = createSignal<string[]>();
	const activeTags = createMemo(() => {
		const pending = pendingTags();
		if (pending) return pending;
		const word = tags();
		return literalPixivTag() && word
			? [word]
			: splitSearchTerms(provider, word);
	});

	const [choices, setChoices] = createSignal<Record<string, string>>({});
	const [firstPage, setFirstPage] = createSignal(1);
	const [mounted, setMounted] = createSignal(false);
	const [scope, setScope] = createSignal<string>();
	const [scrollArea, setScrollArea] = createSignal<HTMLDivElement>();
	const [hasScrolled, setHasScrolled] = createSignal(false);
	// Child grid disposal unregisters the handle during owner cleanup.
	const [gridHandle, setGridHandle] = createSignal<
		ViewerGridHandle | undefined
	>(undefined, { ownedWrite: true });
	const [restorePending, setRestoring] = createSignal(false, {
		ownedWrite: true,
	});
	const [prepending, setPrepending] = createSignal(false);
	const restoring = () => (restorePending() || prepending()) && !!scrollArea();
	let restoreAfterPage: number | undefined;
	let prependFrom: number | undefined;
	let revision = 0;
	let scrollTop = 0;
	let anchor: ScrollAnchor | undefined;
	let detailPage: number | undefined;
	const getSessionSnapshot = () => {
		const currentScope = scope();
		if (currentScope === undefined) return;
		const currentFeed = pixivFeed();
		return {
			tags: tags(),
			pixivFeed: currentFeed,
			bookmarkFilter:
				currentFeed === "bookmarks" ? bookmarkFilter() : undefined,
			author: author(),
			literalPixivTag: literalPixivTag(),
			page: anchor?.page ?? firstPage(),
			anchor: anchor && { index: anchor.index, offset: anchor.offset },
			choices: choices(),
			detailPage,
			draft: draft(),
			provider,
			scope: currentScope,
			scrollTop,
		};
	};
	const persist = (snapshot = getSessionSnapshot()) => {
		if (!snapshot) return;
		try {
			sessionStorage.setItem(key, JSON.stringify(snapshot));
		} catch {
			/* optional browser storage */
		}
	};

	function resetScroll(area: HTMLDivElement | undefined) {
		cancelTagChanges();
		revision++;
		restoreAfterPage = undefined;
		setPrepending(false);
		anchor = undefined;
		scrollTop = 0;
		detailPage = undefined;
		setFirstPage(1);
		setHasScrolled(false);
		setRestoring(false);
		if (area) area.scrollTop = 0;
	}

	function sampleRestoreScope(currentScope: string) {
		const previousScope = untrack(scope);
		if (currentScope === previousScope) return;
		return {
			currentScope,
			previousScope,
			area: untrack(scrollArea),
			feed: untrack(pixivFeed),
			onDetail: untrack(() => selectedPostId?.() !== undefined),
		};
	}
	function restoreScope(input: ReturnType<typeof sampleRestoreScope>) {
		if (!input) return;
		const { currentScope, previousScope, area, feed, onDetail } = input;
		if (previousScope !== undefined) {
			// The same Pixiv screen can change accounts while it is mounted.
			resetScroll(area);
			setBookmarkFilter(defaultBookmarkFilter);
			if (feed === "bookmarks") setPixivFeed("daily");
			setScope(currentScope);
			return;
		}
		const saved = loadViewerSession(provider);
		if (saved) {
			setLiteralPixivTag(provider === "pixiv" && saved.literalPixivTag);
			setAuthor(provider === "pixiv" ? saved.author : undefined);
			const savedFeed =
				provider === "pixiv" &&
				((saved.pixivFeed !== "follow" && saved.pixivFeed !== "bookmarks") ||
					saved.scope === currentScope)
					? (saved.pixivFeed ?? "daily")
					: "daily";
			setPixivFeed(savedFeed);
			if (savedFeed === "bookmarks")
				setBookmarkFilter(saved.bookmarkFilter ?? defaultBookmarkFilter);
			setTags(saved.tags);
			setDraft(saved.draft);
			setChoices(saved.choices);
			if (
				saved.scope === currentScope ||
				(!identity && saved.scope === undefined)
			) {
				if (saved.anchor) anchor = { page: saved.page, ...saved.anchor };
				scrollTop = saved.scrollTop;
				detailPage = onDetail ? saved.detailPage : undefined;
				setFirstPage(detailPage ?? saved.page);
				setRestoring(Boolean(anchor || scrollTop));
			}
		}
		setScope(currentScope);
	}
	if (identity) {
		onSettled(() => {
			setMounted(true);
		});
		createEffect(
			() => (mounted() && identity.ready() ? initialScope() : undefined),
			(currentScope) => {
				if (currentScope === undefined) return;
				let cancelled = false;
				// Restore saved search state after the account update has committed.
				// The collection hides results from the previous account in the meantime.
				queueMicrotask(() => {
					if (!cancelled)
						restoreScope(untrack(() => sampleRestoreScope(currentScope)));
				});
				return () => {
					cancelled = true;
				};
			},
		);
	} else {
		onSettled(() =>
			restoreScope(untrack(() => sampleRestoreScope(initialScope()))),
		);
	}
	createEffect(getSessionSnapshot, (snapshot) => {
		if (snapshot) persist(snapshot);
	});
	onCleanup(() => {
		revision++;
		persist();
	});

	const queryKey = (
		word: string,
		mappings: Record<string, string>,
		literal = literalPixivTag(),
		userId: string | null = author()?.id ?? null,
		feed = pixivFeed(),
		bookmark = bookmarkFilter(),
		page = firstPage(),
	) =>
		viewerSearchKey(
			provider,
			scope() ?? initialScope(),
			page,
			word,
			mappings,
			literal,
			userId,
			feed,
			bookmark,
		);
	const searchSnapshot = () => {
		const word = tags(),
			mappings = choices(),
			literal = literalPixivTag(),
			userId = author()?.id,
			feed = pixivFeed(),
			bookmark = showingBookmarks() ? bookmarkFilter() : undefined;
		return {
			key: queryKey(word, mappings, literal, userId ?? null, feed),
			load: (pageParam: number, signal?: AbortSignal) =>
				run(
					{
						tags: word,
						page: pageParam,
						...(provider === "pixiv" && feed !== "bookmarks"
							? { pixivFeed: feed }
							: {}),
					},
					mappings,
					literal,
					userId,
					bookmark,
					signal,
				),
		};
	};
	const queryOptions: () => InfiniteQueryObserverOptions<
		ViewerQueryPage<T>,
		Error,
		InfiniteData<ViewerQueryPage<T>, number>,
		ReturnType<typeof queryKey>,
		number
	> = () => {
		const snapshot = searchSnapshot();
		return {
			queryKey: snapshot.key,
			queryFn: async ({ pageParam }) => ({
				id: pageParam,
				result: await snapshot.load(pageParam),
			}),
			...viewerPagination(firstPage()),
			placeholderData: { pages: [], pageParams: [] },
			enabled: scope() !== undefined,
			gcTime: identity ? 0 : undefined,
			staleTime: 30_000,
			// Refetching an infinite query replays every loaded provider page.
			refetchOnMount: false,
			refetchOnWindowFocus: false,
			refetchOnReconnect: false,
			retry: false,
		};
	};
	const useServerData = isServer || isHydrating();
	const results = (() => {
		if (useServerData) {
			// Keep the adapter's SSR hydration adoption for the route loader's data.
			const hydrated = useInfiniteQuery(queryOptions);
			return () => hydrated;
		}
		return observeInfiniteQuery(client, queryOptions);
	})();
	const collection = createMemo(() => {
		// A newly connected account must not keep clickable tiles from its predecessor.
		if (identity && mounted() && scope() !== initialScope()) return;
		const query = results();
		const { dataUpdatedAt: _dataUpdatedAt } = query;
		// On hydration the cache may be ready before the adapter's data projection.
		const data = useServerData
			? client.getQueryData<InfiniteData<ViewerQueryPage<T>, number>>(
					queryKey(tags(), choices()),
				)
			: query.data;
		if (!data || !data.pages.length) return;
		const positions = new Map<number, Position>();
		const posts: T["posts"][number][] = [];
		const firstPage = data.pages[0].result;
		const firstOnly = new Set(firstPage.posts.map((post) => post.id));
		const grows = data.pages.map(({ result: page }, i) => {
			const length = posts.length;
			page.posts.forEach((post, index) => {
				if (i > 0) firstOnly.delete(post.id);
				if (positions.has(post.id)) return;
				positions.set(post.id, { page: data.pageParams[i], index });
				posts.push(post);
			});
			return posts.length > length;
		});
		return {
			result: { ...firstPage, posts, hasNextPage: results().hasNextPage },
			pages: data,
			positions,
			lastPageGrew: grows.at(-1) === true,
			firstPageGrew: firstOnly.size > 0,
		};
	});
	const state = createMemo(() =>
		toQueryUiState<T>({
			data: collection()?.result,
			error: results().error,
			status: results().status,
			fetchStatus: results().fetchStatus,
		}),
	);

	function rememberScroll() {
		const area = scrollArea();
		if (!area || restorePending()) return;
		// Allow the user to keep scrolling while waiting for the previous response.
		// Once the first page changes, browser anchoring may emit transient positions.
		if (prepending() && collection()?.pages.pageParams[0] !== prependFrom)
			return;
		scrollTop = area.scrollTop;
		if (scrollTop === 0 && collection()?.pages.pageParams[0] === 1) {
			anchor = undefined;
			persist();
			return;
		}
		const visible = gridHandle()?.getAnchor();
		const position = visible && collection()?.positions.get(visible.id);
		if (position && visible) anchor = { ...position, offset: visible.offset };
		persist();
	}
	function handleScroll() {
		if (
			provider === "pixiv" &&
			!restoring() &&
			(scrollArea()?.scrollTop ?? 0) > 0
		)
			setHasScrolled(true);
		rememberScroll();
	}
	createEffect(
		() => {
			const id = selectedPostId?.();
			return {
				id,
				position:
					id === undefined ? undefined : collection()?.positions.get(id),
				snapshot: getSessionSnapshot(),
			};
		},
		({ id, position, snapshot }) => {
			if (position) detailPage = position.page;
			else if (id === undefined) detailPage = undefined;
			if (snapshot) persist({ ...snapshot, detailPage });
		},
	);

	// Restoring by page and ordinal avoids storing remote posts (including private
	// artwork IDs) and allows a cold reload to start near the last visible tile.
	createEffect(
		() => {
			const area = scrollArea();
			const handle = gridHandle();
			const loaded = collection();
			if (
				!restorePending() ||
				prepending() ||
				!area ||
				!loaded ||
				(restoreAfterPage !== undefined &&
					loaded.pages.pageParams[0] !== restoreAfterPage) ||
				(loaded.result.posts.length && !handle)
			)
				return;
			const saved = anchor;
			const pageIndex = saved
				? loaded.pages.pageParams.indexOf(saved.page)
				: -1;
			const jumpPage =
				saved && pageIndex < 0 && firstPage() !== saved.page
					? saved.page
					: undefined;
			const post =
				saved && loaded.pages.pages[pageIndex]?.result.posts[saved.index];
			return {
				area,
				handle,
				jumpPage,
				anchor:
					post && saved ? { id: post.id, offset: saved.offset } : undefined,
			};
		},
		(target) => {
			if (!target) return;
			if (target.jumpPage !== undefined) {
				// A reloaded detail can start on a different page than its collection's viewport.
				restoreAfterPage = target.jumpPage;
				setFirstPage(target.jumpPage);
				return;
			}
			let cancelled = false;
			const restore = async () => {
				if (target.anchor && target.handle) {
					await target.handle.restoreAnchor(target.anchor);
				} else {
					target.area.scrollTop = scrollTop;
				}
				if (!cancelled) {
					restoreAfterPage = undefined;
					setRestoring(false);
				}
			};
			const frame = requestAnimationFrame(() => {
				void restore();
			});
			return () => {
				cancelled = true;
				cancelAnimationFrame(frame);
			};
		},
	);
	function registerGrid(handle: ViewerGridHandle | undefined) {
		setGridHandle(handle);
		if (!handle && (anchor || scrollTop)) setRestoring(true);
	}

	async function loadMore() {
		if (
			scope() !== undefined &&
			!restoring() &&
			results().hasNextPage &&
			!results().isFetching
		) {
			await results().fetchNextPage({ cancelRefetch: false });
		}
	}
	async function loadPrevious() {
		if (
			scope() === undefined ||
			restoring() ||
			!results().hasPreviousPage ||
			results().isFetching
		)
			return;
		const area = scrollArea();
		const previousRevision = revision;
		const previousFirst = collection()?.pages.pageParams[0];
		rememberScroll();
		// Freeze the visible row until the prepended page has reached both the query
		// observer and the virtual grid. Browser scroll anchoring may emit intermediate scroll events.
		if (area) {
			prependFrom = previousFirst;
			setPrepending(true);
		}
		try {
			const { data } = await results().fetchPreviousPage({
				cancelRefetch: false,
			});
			if (revision !== previousRevision || !area || area !== scrollArea())
				return;
			const newFirst = data?.pageParams[0];
			if (
				newFirst !== undefined &&
				newFirst !== previousFirst &&
				(anchor || scrollTop)
			) {
				restoreAfterPage = newFirst;
				setRestoring(true);
			}
		} finally {
			if (revision === previousRevision) setPrepending(false);
		}
	}

	function restart(
		word: string,
		mappings: Record<string, string>,
		literal = false,
		nextAuthor?: typeof authorSchema.infer,
		feed = pixivFeed(),
		bookmark = bookmarkFilter(),
	) {
		const nextKey = queryKey(
			word,
			mappings,
			literal,
			nextAuthor?.id ?? null,
			feed,
			bookmark,
			1,
		);
		const cached = client.getQueryState(nextKey);
		resetScroll(scrollArea());
		setAuthor(nextAuthor);
		setPixivFeed(feed);
		setBookmarkFilter(bookmark);
		setLiteralPixivTag(literal);
		setTags(word);
		setChoices(mappings);
		if (cached) void client.resetQueries({ queryKey: nextKey, exact: true });
	}
	function applyTags(value: string, literal = false) {
		const word = value.trim();
		const active = new Set(
			splitSearchTerms(provider, word).map((token) =>
				token.replace(/^[-~]/, ""),
			),
		);
		const mappings = literal
			? {}
			: Object.fromEntries(
					Object.entries(choices()).filter(([tag]) => active.has(tag)),
				);
		commitSearch({ tags: word, literalPixivTag: literal, choices: mappings });
	}
	function submit(value: string, literal = false) {
		setDraft("");
		applyTags(value, literal);
	}
	function cancelTagChanges() {
		scheduleTags.clear();
		setPendingTags(undefined);
	}
	const scheduleTags = debounce((next: string[]) => {
		const word = next.join(" ");
		if (word === tags() && !literalPixivTag()) {
			cancelTagChanges();
			return;
		}
		applyTags(word);
	}, SEARCH_APPLY_DEBOUNCE_MS);
	function queueTagChanges(next: string[]) {
		setPendingTags(next);
		scheduleTags(next);
	}
	function termsWith(additions: string[]) {
		// Pixiv's exact-tag search only accepts a single literal tag.
		const existing = pendingTags() ?? (literalPixivTag() ? [] : activeTags());
		return [...new Set([...existing, ...additions])];
	}
	function submitDraft() {
		const value = draft().trim();
		const pending = pendingTags();
		setDraft("");
		if (value) {
			applyTags(termsWith(splitSearchTerms(provider, value)).join(" "));
		} else if (pending) {
			applyTags(pending.join(" "));
		} else {
			applyTags(tags(), literalPixivTag());
		}
	}
	function commitSearch(entry: ViewerSearchHistoryEntry) {
		restart(entry.tags, entry.choices, entry.literalPixivTag);
		if (entry.tags) onCommitSearch?.(entry);
	}
	function choose(tag: string, name: string) {
		if (choices()[tag] !== name)
			commitSearch({
				tags: tags(),
				literalPixivTag: literalPixivTag(),
				choices: { ...choices(), [tag]: name },
			});
	}
	const canAutoLoadNext = () =>
		scope() !== undefined &&
		results().hasNextPage &&
		collection()?.lastPageGrew === true;

	return {
		pixivFeed,
		showingBookmarks,
		bookmarkFilter,
		selectBookmarkFilter: (bookmark: PixivBookmarkFilter) =>
			restart("", {}, false, undefined, "bookmarks", bookmark),
		selectFeed: (feed: PixivCollection) => {
			setDraft("");
			restart("", {}, false, undefined, feed);
		},
		author,
		openAuthor: (id: string, name: string) => {
			setDraft("");
			restart("", {}, false, { id, name });
		},
		draft,
		setDraft,
		committedTags: tags,
		searchSnapshot,
		activeTags,
		selectTag: (tag: string) => queueTagChanges(termsWith([tag])),
		removeTag: (index: number) =>
			queueTagChanges(activeTags().filter((_, i) => i !== index)),
		submitDraft,
		get results() {
			return results();
		},
		state,
		rememberScroll,
		handleScroll,
		scrollArea,
		setScrollArea,
		gridHandle,
		setGridHandle: registerGrid,
		restoring,
		hasNextPage: () => results().hasNextPage,
		hasPreviousPage: () => results().hasPreviousPage,
		canAutoLoadNext,
		onlyFillViewport: () => provider === "pixiv" && !hasScrolled(),
		canAutoLoadPrevious: () =>
			scope() !== undefined &&
			results().hasPreviousPage &&
			collection()?.firstPageGrew === true,
		loadMore,
		loadPrevious,
		submit,
		restoreSearch: (entry: ViewerSearchHistoryEntry) => {
			setDraft("");
			commitSearch(entry);
		},
		choose,
	};
}
