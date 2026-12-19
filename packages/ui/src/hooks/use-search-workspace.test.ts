import {
	createMemoryHistory,
	useLocation,
	useRouter,
} from "@tanstack/solid-router";
import { createRoot, createSignal, flush } from "solid-js";
import { afterEach, assert, expect, it, vi } from "vitest";
import {
	resetSearchState,
	searchState,
	setSearchState,
} from "../stores/search-store";
import { useScrollRestoration } from "./scroll-container";
import { useSearchWorkspace } from "./use-search-workspace";
import { readPersistedSearchScrollPosition } from "./use-current-search-persistence";

vi.mock("@tanstack/solid-router", async (importOriginal) => ({
	...(await importOriginal<typeof import("@tanstack/solid-router")>()),
	useRouter: vi.fn(),
	useLocation: vi.fn(),
}));
vi.mock("@tanstack/solid-query", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@tanstack/solid-query")>();
	return {
		...actual,
		useQueryClient: () => new actual.QueryClient(),
		useQuery: () => ({}),
	};
});
vi.mock("../utils/observe-query", () => ({
	observeInfiniteQuery: () => () => ({}),
}));
vi.mock("./scroll-container", () => ({
	useScrollRestoration: vi.fn(),
	scrollToPosition: vi.fn(),
}));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	resetSearchState();
	flush();
});

it("keeps the scroll key across snapshot replacements and saves outgoing positions independently on push and back", async () => {
	const stored = new Map<string, string>();
	vi.stubGlobal("sessionStorage", {
		getItem: (key: string) => stored.get(key) ?? null,
		setItem: (key: string, value: string) => stored.set(key, value),
	});
	const history = createMemoryHistory({ initialEntries: ["/search"] });
	const first = history.location.state.__TSR_key;
	assert.isDefined(first);
	const [location, setLocation] = createSignal(history.location);
	const unsubscribe = history.subscribe((event) => setLocation(event.location));
	vi.mocked(useRouter).mockReturnValue({ history } as ReturnType<
		typeof useRouter
	>);
	vi.mocked(useLocation).mockReturnValue(() => ({
		...location(),
		search: {},
		searchStr: location().search,
		publicHref: location().href,
		external: false,
	}));
	const query = () => ({ queryKey: ["filters"] });
	const { workspace, dispose } = createRoot((dispose) => ({
		dispose,
		workspace: useSearchWorkspace({
			searchMedia: vi.fn(),
			queries: {
				tags: query,
				sources: query,
				projects: query,
				authors: query,
				ips: query,
				characters: query,
			},
			historyClient: {
				capture: async () => ({ id: "snapshot" }),
				get: vi.fn(),
			},
			operations: {
				deleteMedia: vi.fn(),
				copyMedia: vi.fn(),
				moveMedia: vi.fn(),
			},
			notify: { success: vi.fn() },
		}),
	}));
	try {
		flush();
		const scroll = vi.mocked(useScrollRestoration).mock.calls[0][0];
		const local = history.location.state.__TSR_key;
		scroll.setPosition(first, 42);
		flush();
		await Promise.resolve();
		flush();
		expect(history.location.href).toBe("/search?search=snapshot");
		expect(history.location.state.__TSR_key).not.toBe(local);
		expect(scroll.restoreKey()).toBe(first);
		expect(searchState.scrollY).toBe(42);

		setSearchState((draft) => {
			draft.searchQuery = "next";
		});
		flush();
		workspace.page.handleSearch();
		expect(
			readPersistedSearchScrollPosition("all", { historyEntryKey: first }),
		).toBe(42);
		flush();
		const second = scroll.restoreKey();
		assert.isDefined(second);
		expect(second).not.toBe(first);
		scroll.setPosition(second, 85);
		scroll.setPosition(first, 123);
		flush();
		await Promise.resolve();
		flush();
		expect(scroll.restoreKey()).toBe(second);
		expect(searchState.scrollY).toBe(85);
		expect(
			readPersistedSearchScrollPosition("all", { historyEntryKey: first }),
		).toBe(123);
		history.back();
		flush();
		scroll.setPosition(second, 99);
		flush();
		expect(scroll.restoreKey()).toBe(first);
		expect(searchState.scrollY).toBe(123);
		history.forward();
		flush();
		expect(searchState.scrollY).toBe(99);
	} finally {
		dispose();
		unsubscribe();
		history.destroy();
	}
});
