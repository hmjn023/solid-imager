import type { Page } from "@playwright/test";
import { apiPathPattern, apiRequest } from "./support/api";
import {
	E2E_PRIMARY_FILE_NAME,
	E2E_PRIMARY_MEDIA_ID,
	E2E_SIMILAR_MEDIA_ID,
	E2E_SOURCE_ID,
	E2E_SOURCE_NAME,
	mediaPath,
	sourcePath,
} from "./support/fixture";
import {
	expect,
	expectRouteHealthy,
	test,
	waitForAppHydration,
} from "./support/test";

const routeErrorMarkup = [
	"画面を読み込んでいます...",
	"画面を表示できませんでした",
	"[object Object]",
];
const isProduction = process.env.E2E_MODE === "production";
const DEV_TTFB_BUDGET_MS = 12_000;
const DEV_RELOAD_NAVIGATION_BUDGET_MS = 5_000;
const TTFB_BUDGET_MS = isProduction ? 1_000 : DEV_TTFB_BUDGET_MS;
const SPA_CONTENT_BUDGET_MS = isProduction ? 1_500 : 6_000;
// The first browser navigation in Vite dev mode also compiles the route's
// client graph. Keep the performance guard strict for production while
// allowing that one-time development cost.
const DEV_DIRECT_NAVIGATION_BUDGET_MS = 20_000;

const searchFilterEndpoints = [
	"/api/tags",
	"/api/sources",
	"/api/projects",
	"/api/ips",
	"/api/characters",
	"/api/authors",
] as const;

const mediaDetailHydratedEndpoints = [
	`/api/sources/${E2E_SOURCE_ID}/media/${E2E_PRIMARY_MEDIA_ID}/details`,
	`/api/media/${E2E_PRIMARY_MEDIA_ID}/projects`,
	"/api/projects",
	"/api/ips",
	"/api/characters",
] as const;

async function expectSsrHtmlHealthy(response: {
	status(): number;
	text(): Promise<string>;
}): Promise<void> {
	expect(response.status()).toBeLessThan(500);
	const html = await response.text();
	for (const markup of routeErrorMarkup) {
		expect(html).not.toContain(markup);
	}
}

async function expectTtfbWithinBudget(page: Page): Promise<void> {
	const responseStartMs = await page.evaluate(() => {
		const navigation = performance.getEntriesByType("navigation").at(0) as
			| PerformanceNavigationTiming
			| undefined;
		return navigation?.responseStart ?? Number.POSITIVE_INFINITY;
	});
	expect(responseStartMs).toBeLessThan(TTFB_BUDGET_MS);
}

type RouteCase = {
	tag?: string;
	name: string;
	path: string;
	heading: string;
	readyMediaLink?: string;
	readyButton?: string;
	clientEndpoints?: readonly string[];
	serverEndpoints?: readonly string[];
	seedSearchSession?: boolean;
	directBudgetMs: number;
	reloadBudgetMs: number;
};

const routeCases: readonly RouteCase[] = [
	...[
		{
			name: "jobs",
			path: "/jobs",
			heading: "ジョブ",
			serverEndpoints: ["/api/jobs", "/api/jobs/types"],
		},
		{ name: "about", path: "/about", heading: "Solid Imagerについて" },
	].map((route) => ({
		...route,
		directBudgetMs: isProduction ? 1_500 : DEV_DIRECT_NAVIGATION_BUDGET_MS,
		reloadBudgetMs: isProduction ? 1_500 : DEV_RELOAD_NAVIGATION_BUDGET_MS,
	})),
	{
		name: "global search",
		tag: "@dev-smoke",
		path: "/search",
		heading: "すべてのメディア",
		readyMediaLink: E2E_PRIMARY_FILE_NAME,
		seedSearchSession: true,
		clientEndpoints: ["/api/media/search"],
		directBudgetMs: isProduction ? 1_500 : DEV_DIRECT_NAVIGATION_BUDGET_MS,
		reloadBudgetMs: isProduction ? 1_000 : DEV_RELOAD_NAVIGATION_BUDGET_MS,
	},
	{
		name: "settings",
		path: "/config",
		heading: "設定",
		serverEndpoints: ["/api/config"],
		directBudgetMs: isProduction ? 1_500 : DEV_DIRECT_NAVIGATION_BUDGET_MS,
		reloadBudgetMs: isProduction ? 1_500 : DEV_RELOAD_NAVIGATION_BUDGET_MS,
	},
	{
		name: "entity manager",
		path: "/manager",
		heading: "管理",
		serverEndpoints: ["/api/projects", "/api/ips", "/api/characters"],
		directBudgetMs: isProduction ? 1_500 : DEV_DIRECT_NAVIGATION_BUDGET_MS,
		reloadBudgetMs: isProduction ? 1_500 : DEV_RELOAD_NAVIGATION_BUDGET_MS,
	},
	{
		name: "seeded source",
		path: sourcePath(),
		heading: E2E_SOURCE_NAME,
		directBudgetMs: isProduction ? 1_500 : DEV_DIRECT_NAVIGATION_BUDGET_MS,
		reloadBudgetMs: isProduction ? 1_000 : DEV_RELOAD_NAVIGATION_BUDGET_MS,
	},
	{
		name: "seeded media detail",
		tag: "@dev-smoke",
		path: mediaPath(),
		heading: E2E_PRIMARY_FILE_NAME,
		serverEndpoints: [
			`/api/sources/${E2E_SOURCE_ID}/media/${E2E_PRIMARY_MEDIA_ID}/details`,
		],
		directBudgetMs: isProduction ? 1_500 : DEV_DIRECT_NAVIGATION_BUDGET_MS,
		reloadBudgetMs: isProduction ? 1_000 : DEV_RELOAD_NAVIGATION_BUDGET_MS,
	},
];

test("workspace pages and selected data render with JavaScript disabled", async ({
	browser,
	baseURL,
}) => {
	const context = await browser.newContext({
		baseURL,
		javaScriptEnabled: false,
	});
	try {
		const page = await context.newPage();
		for (const { path, heading } of [
			...routeCases,
			{ path: "/statistics", heading: "ライブラリ統計" },
			{ path: "/danbooru", heading: "Danbooru" },
			{ path: "/danbooru/333", heading: "Danbooru #333" },
			{ path: "/pixiv", heading: "pixiv" },
			{ path: "/pixiv/333", heading: "pixiv #333" },
		]) {
			const response = await page.goto(path);
			expect(response?.ok(), path).toBe(true);
			await expect(
				page.getByRole("link", { name: "ライブラリ", exact: true }),
			).toBeVisible();
			await expect(
				page
					.locator("#main-content")
					.getByText(heading, { exact: true })
					.first(),
			).toBeVisible();
		}
		await context.addCookies([
			{ name: "solid-imager.locale", value: "en", url: baseURL ?? page.url() },
		]);
		await page.goto("/about");
		await expect(page.locator("html")).toHaveAttribute("lang", "en");
		await expect(
			page.getByRole("heading", { name: "About Solid Imager", level: 1 }),
		).toBeVisible();
		await expect(
			page.getByRole("link", { name: "Library", exact: true }),
		).toBeVisible();
		await page.goto("/manager");
		await expect(
			page
				.getByRole("navigation", { name: "Manager categories" })
				.getByRole("button", { name: /Projects/ }),
		).toBeVisible();
		await page.goto("/design-lab");
		await expect(
			page.getByRole("navigation", { name: "デザイン案ナビゲーション" }),
		).toBeVisible();
	} finally {
		await context.close();
	}
});

test.describe("direct navigation and reload", () => {
	for (const routeCase of routeCases) {
		test(
			`${routeCase.name} renders after direct navigation and reload`,
			{ tag: routeCase.tag },
			async ({ page, browserHealth, request }) => {
				if (routeCase.name === "jobs") {
					const reservation = await apiRequest(
						request,
						"media/reserveUploads",
						{
							sourceId: E2E_SOURCE_ID,
							filenames: ["route-reload-reservation.png"],
						},
					);
					expect(reservation.ok()).toBe(true);
					const { jobId } = await reservation.json();
					const cancelled = await apiRequest(request, "jobs/cancel", {
						id: jobId,
					});
					expect(cancelled.ok()).toBe(true);
					expect(await cancelled.json()).toMatchObject({ status: "cancelled" });
				}
				if (routeCase.seedSearchSession) {
					await page.addInitScript((fileName) => {
						sessionStorage.setItem(
							"solid-imager:search-state:current-all",
							JSON.stringify({
								mode: "simple",
								selectedSource: "",
								value: {
									type: "group",
									operator: "and",
									children: [
										{
											type: "criterion",
											target: "keyword",
											operator: "contains",
											value: fileName,
										},
									],
								},
								sort: "date",
								order: "desc",
							}),
						);
					}, E2E_PRIMARY_FILE_NAME);
				}

				const directRequestCheckpoint = browserHealth.requestCheckpoint();
				const directNavigationStartedAt = Date.now();
				const response = await page.goto(routeCase.path);
				expect(response?.ok()).toBeTruthy();
				if (!response) {
					throw new Error(
						`Direct navigation did not receive a response for ${routeCase.path}`,
					);
				}
				await expectSsrHtmlHealthy(response);
				await expect(
					page
						.locator("#main-content")
						.getByText(routeCase.heading, { exact: true })
						.first(),
				).toBeVisible();
				if (routeCase.readyMediaLink) {
					await expect(
						page.getByRole("link", {
							name: new RegExp(routeCase.readyMediaLink),
						}),
					).toBeVisible();
				}
				if (routeCase.readyButton) {
					await expect(
						page.getByRole("button", {
							name: routeCase.readyButton,
							exact: true,
						}),
					).toBeVisible();
				}
				await waitForAppHydration(page);
				if (routeCase.seedSearchSession) {
					await expect(page).toHaveURL(/\?search=[0-9a-f-]{36}$/);
					await expect(
						page.locator(
							`#main-content [data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`,
						),
					).toHaveCount(0);
				}
				const directNavigationElapsedMs =
					Date.now() - directNavigationStartedAt;
				browserHealth.recordNavigation(
					`${routeCase.name} direct navigation`,
					directNavigationElapsedMs,
					directRequestCheckpoint,
				);
				expect(directNavigationElapsedMs).toBeLessThan(
					routeCase.directBudgetMs,
				);
				await expectTtfbWithinBudget(page);
				for (const endpoint of routeCase.clientEndpoints ?? []) {
					expect(
						browserHealth.apiRequestCountPathSince(
							directRequestCheckpoint,
							endpoint,
						),
						`Direct navigation should request ${endpoint} once`,
					).toBe(1);
				}
				for (const endpoint of routeCase.serverEndpoints ?? []) {
					expect(
						browserHealth.apiRequestCountPathSince(
							directRequestCheckpoint,
							endpoint,
						),
						`Direct navigation should reuse the server results for ${endpoint}`,
					).toBe(0);
				}
				await expectRouteHealthy(page);

				const reloadRequestCheckpoint = browserHealth.requestCheckpoint();
				const reloadStartedAt = Date.now();
				const reloadResponse = await page.reload();
				expect(reloadResponse?.ok()).toBeTruthy();
				if (!reloadResponse) {
					throw new Error(
						`Reload did not receive a response for ${routeCase.path}`,
					);
				}
				await expectSsrHtmlHealthy(reloadResponse);
				await expect(
					page
						.locator("#main-content")
						.getByText(routeCase.heading, { exact: true })
						.first(),
				).toBeVisible();
				if (routeCase.readyMediaLink) {
					await expect(
						page.getByRole("link", {
							name: new RegExp(routeCase.readyMediaLink),
						}),
					).toBeVisible();
				}
				if (routeCase.readyButton) {
					await expect(
						page.getByRole("button", {
							name: routeCase.readyButton,
							exact: true,
						}),
					).toBeVisible();
				}
				await waitForAppHydration(page);
				const reloadElapsedMs = Date.now() - reloadStartedAt;
				browserHealth.recordNavigation(
					`${routeCase.name} reload`,
					reloadElapsedMs,
					reloadRequestCheckpoint,
				);
				expect(reloadElapsedMs).toBeLessThan(routeCase.reloadBudgetMs);
				await expectTtfbWithinBudget(page);
				for (const endpoint of routeCase.clientEndpoints ?? []) {
					expect(
						browserHealth.apiRequestCountPathSince(
							reloadRequestCheckpoint,
							endpoint,
						),
						`Reload should reuse the server results for ${endpoint}`,
					).toBe(0);
				}
				for (const endpoint of routeCase.serverEndpoints ?? []) {
					expect(
						browserHealth.apiRequestCountPathSince(
							reloadRequestCheckpoint,
							endpoint,
						),
						`Reload should reuse the server results for ${endpoint}`,
					).toBe(0);
				}
				await expectRouteHealthy(page);
			},
		);
	}
});

test(
	"canonical navigation and cache revisit do not duplicate route queries",
	{ tag: "@dev-smoke" },
	async ({ page, browserHealth }) => {
		const searchPages: string[] = [];
		page.on("request", (request) => {
			if (
				new URL(request.url()).pathname !== "/api/media/search" ||
				request.method() !== "POST"
			)
				return;
			searchPages.push(request.postData() ?? "");
		});
		const assertUniqueSearchPages = (checkpoint: number) => {
			const pages = searchPages.slice(checkpoint);
			expect(new Set(pages).size).toBe(pages.length);
		};

		await page.goto("/");
		await waitForAppHydration(page);

		const searchCheckpoint = browserHealth.requestCheckpoint();
		const firstSearchPage = searchPages.length;
		await expect(page).toHaveURL(/\/search(?:\?.*)?$/);
		const searchLink = page.getByRole("link", {
			name: "ライブラリ",
			exact: true,
		});
		await searchLink.hover();
		await expect(page).toHaveURL(/\/search(?:\?.*)?$/);
		expect(
			browserHealth.apiRequestCountPathSince(searchCheckpoint, "/api/tags"),
		).toBeLessThanOrEqual(1);

		const searchNavigationStartedAt = Date.now();
		await searchLink.click();
		await expect(page).toHaveURL(/\/search(?:\?.*)?$/);
		await expect(
			page.getByRole("link", { name: new RegExp(E2E_PRIMARY_FILE_NAME) }),
		).toBeVisible();
		await waitForAppHydration(page);
		const searchNavigationElapsedMs = Date.now() - searchNavigationStartedAt;
		browserHealth.recordNavigation(
			"search SPA navigation",
			searchNavigationElapsedMs,
			searchCheckpoint,
		);
		expect(searchNavigationElapsedMs).toBeLessThan(SPA_CONTENT_BUDGET_MS);
		for (const endpoint of searchFilterEndpoints) {
			expect(
				browserHealth.apiRequestCountPathSince(searchCheckpoint, endpoint),
				`Search intent prefetch duplicated ${endpoint}`,
			).toBeLessThanOrEqual(1);
		}
		assertUniqueSearchPages(firstSearchPage);
		await expectRouteHealthy(page);

		const sourceMediaCheckpoint = browserHealth.requestCheckpoint();
		const firstSourcePage = searchPages.length;
		const sourceMediaNavigationStartedAt = Date.now();
		await page.getByRole("link", { name: new RegExp(E2E_SOURCE_NAME) }).click();
		await expect(page).toHaveURL(new RegExp(`${sourcePath()}/?$`));
		await expect(
			page
				.locator("#main-content")
				.getByText(E2E_SOURCE_NAME, { exact: true })
				.first(),
		).toBeVisible();
		await expect(
			page.getByRole("link", { name: new RegExp(E2E_PRIMARY_FILE_NAME) }),
		).toBeVisible();
		await waitForAppHydration(page);
		const sourceMediaNavigationElapsedMs =
			Date.now() - sourceMediaNavigationStartedAt;
		browserHealth.recordNavigation(
			"source media SPA navigation",
			sourceMediaNavigationElapsedMs,
			sourceMediaCheckpoint,
		);
		expect(sourceMediaNavigationElapsedMs).toBeLessThan(SPA_CONTENT_BUDGET_MS);
		assertUniqueSearchPages(firstSourcePage);
		await expectRouteHealthy(page);

		// Intent loaders must not mutate the shared search store while the user is
		// merely hovering a link from another search-backed route.
		const sourceSearchInput = page.getByRole("combobox", {
			name: "メディアを検索",
			exact: true,
		});
		await sourceSearchInput.fill(E2E_PRIMARY_FILE_NAME);
		await page.getByRole("link", { name: "ライブラリ", exact: true }).hover();
		await page.waitForTimeout(300);
		await expect(sourceSearchInput).toHaveValue(E2E_PRIMARY_FILE_NAME);
		await expect(
			page.getByRole("link", { name: new RegExp(E2E_PRIMARY_FILE_NAME) }),
		).toBeVisible();

		const detailCheckpoint = browserHealth.requestCheckpoint();
		const detailNavigationStartedAt = Date.now();
		const primaryResult = page.getByRole("link", {
			name: new RegExp(E2E_PRIMARY_FILE_NAME),
		});
		await primaryResult.click();
		await expect(page).toHaveURL(new RegExp(`${mediaPath()}/?$`));
		await expect(
			page.getByRole("heading", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
		).toBeVisible();
		await waitForAppHydration(page);
		const detailNavigationElapsedMs = Date.now() - detailNavigationStartedAt;
		browserHealth.recordNavigation(
			"media detail SPA navigation",
			detailNavigationElapsedMs,
			detailCheckpoint,
		);
		expect(detailNavigationElapsedMs).toBeLessThan(SPA_CONTENT_BUDGET_MS);
		for (const endpoint of mediaDetailHydratedEndpoints) {
			expect(
				browserHealth.apiRequestCountPathSince(detailCheckpoint, endpoint),
				`Media detail intent prefetch duplicated ${endpoint}`,
			).toBeLessThanOrEqual(1);
		}
		await expectRouteHealthy(page);

		const revisitCheckpoint = browserHealth.requestCheckpoint();
		const firstRevisitPage = searchPages.length;
		const revisitStartedAt = Date.now();
		await page.getByRole("link", { name: "ライブラリ", exact: true }).click();
		await expect(page).toHaveURL(/\/search(?:\?.*)?$/);
		await expect(
			page.getByRole("link", { name: new RegExp(E2E_PRIMARY_FILE_NAME) }),
		).toBeVisible();
		await waitForAppHydration(page);
		const revisitElapsedMs = Date.now() - revisitStartedAt;
		browserHealth.recordNavigation(
			"search cache revisit",
			revisitElapsedMs,
			revisitCheckpoint,
		);
		expect(revisitElapsedMs).toBeLessThan(SPA_CONTENT_BUDGET_MS);
		assertUniqueSearchPages(firstRevisitPage);
		const sourceEvents = apiPathPattern("sources/events");
		const sourceEventRequestCount = browserHealth
			.apiRequests()
			.slice(searchCheckpoint)
			.filter((url) => sourceEvents.test(url)).length;
		expect(sourceEventRequestCount).toBeGreaterThan(0);
		expect(
			sourceEventRequestCount,
			"Source event subscriptions must be shared across cached routes",
		).toBeLessThanOrEqual(3);
		await expectRouteHealthy(page);
	},
);
