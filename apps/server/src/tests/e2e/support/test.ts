import { RetriedGets } from "./retried-gets";
import { join } from "node:path";
import { getE2eRuntimeDir } from "./fixture";
import type { Page, Request } from "@playwright/test";
import { test as base, expect } from "@playwright/test";

// Chromium injects a script into its own standalone media document.
export const nativeMediaSandboxMessage =
	/Blocked script execution in '[^']+\/content(?:\?[^']*)?' because the document's frame is sandboxed/;

type UrlMatcher = RegExp | string;

export type BrowserHealth = {
	allowConsole: (matcher: UrlMatcher) => void;
	allowRequestFailure: (matcher: UrlMatcher, errorMatcher?: UrlMatcher) => void;
	allowRetriedGet: (route: (url: URL) => boolean) => void;
	allowResponseFailure: (matcher: UrlMatcher) => void;
	apiRequestCount: (matcher: UrlMatcher) => number;
	apiRequestCountPathSince: (checkpoint: number, pathname: string) => number;
	apiRequests: () => readonly string[];
	recordContentReady: (label: string, elapsedMs: number) => void;
	recordNavigation: (
		label: string,
		elapsedMs: number,
		requestCheckpoint: number,
	) => void;
	requestCheckpoint: () => number;
};

type BrowserPerformanceMetric = {
	url: string;
	firstContentfulPaintMs: number | null;
	navigation: {
		responseStartMs: number;
		domContentLoadedMs: number;
		loadMs: number;
		transferSize: number;
	} | null;
};

type ContentReadyMetric = {
	label: string;
	elapsedMs: number;
};

type NavigationMetric = ContentReadyMetric & {
	apiRequestCount: number;
	duplicateApiRequests: Array<{ request: string; count: number }>;
};

function summarizeRequests(urls: readonly string[]) {
	const counts = new Map<string, number>();
	for (const requestUrl of urls) {
		const url = new URL(requestUrl);
		counts.set(url.pathname, (counts.get(url.pathname) ?? 0) + 1);
	}
	return {
		apiRequestCount: urls.length,
		duplicateApiRequests: [...counts.entries()]
			.filter(([, count]) => count > 1)
			.map(([request, count]) => ({ request, count })),
	};
}

function matches(value: string, matchers: UrlMatcher[]): boolean {
	return matchers.some((matcher) =>
		typeof matcher === "string" ? value.includes(matcher) : matcher.test(value),
	);
}

export async function expectRouteHealthy(page: Page): Promise<void> {
	// TanStack's default boundary can appear before our localized route boundary.
	expect(
		await page.getByText("Something went wrong!", { exact: true }).count(),
		"The default route error boundary must not be rendered",
	).toBe(0);
	await expect(
		page.getByText("画面を表示できませんでした", { exact: true }),
	).toHaveCount(0);
	await expect(page.getByText("[object Object]", { exact: true })).toHaveCount(
		0,
	);
}

/** Dismiss a known toast before it obscures the next control. */
export async function dismissNotification(page: Page, text: string) {
	await page
		.getByRole("listitem")
		.filter({ hasText: text })
		.getByRole("button", { name: "通知を閉じる", exact: true })
		.click();
}

export async function waitForAppHydration(page: Page): Promise<void> {
	// The polling predicate must be synchronous. A Promise is truthy even
	// when it resolves to false, so it would end polling on the first frame.
	await page.waitForFunction(
		() => document.documentElement.dataset.hydrated === "true",
		undefined,
		{ timeout: 15_000 },
	);
	await page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
			}),
	);
}

async function collectPagePerformance(
	page: Page,
): Promise<BrowserPerformanceMetric> {
	return await page.evaluate(() => {
		const navigation = performance.getEntriesByType("navigation").at(0) as
			| PerformanceNavigationTiming
			| undefined;
		const firstContentfulPaint = performance
			.getEntriesByType("paint")
			.find((entry) => entry.name === "first-contentful-paint");

		return {
			url: window.location.href,
			firstContentfulPaintMs: firstContentfulPaint?.startTime ?? null,
			navigation: navigation
				? {
						responseStartMs: navigation.responseStart,
						domContentLoadedMs: navigation.domContentLoadedEventEnd,
						loadMs: navigation.loadEventEnd,
						transferSize: navigation.transferSize,
					}
				: null,
		};
	});
}

export const test = base.extend<
	{ browserHealth: BrowserHealth },
	{ appServer: string | undefined }
>({
	// Worker fixtures run before beforeAll, including specs writing files
	// that the server must read from the same isolated runtime.
	appServer: [
		// oxlint-disable-next-line no-empty-pattern -- Playwright requires destructured fixture dependencies.
		async ({}, use, worker) => {
			// Playwright captures the bound port from the project server after
			// config evaluation, before starting any test workers.
			if (worker.project.name === "desktop-spa") {
				const port = process.env.E2E_DESKTOP_SPA_PORT;
				if (!port)
					throw new Error("Desktop SPA did not report its listening port");
				return use(`http://127.0.0.1:${port}`);
			}
			const ports = process.env.E2E_WORKER_PORTS;
			if (!ports) return use(undefined);

			const port = ports.split(",")[worker.parallelIndex];
			if (!port)
				throw new Error(`Missing server for worker ${worker.parallelIndex}`);
			if (port !== process.env.E2E_PORT) {
				process.env.E2E_RUNTIME_DIR = join(
					getE2eRuntimeDir(),
					`worker-${worker.parallelIndex}`,
				);
			}
			await use(`http://127.0.0.1:${port}`);
		},
		{ scope: "worker", auto: true },
	],
	baseURL: async ({ baseURL, appServer }, use) => use(appServer ?? baseURL),
	browserHealth: [
		async ({ context, page }, use, testInfo) => {
			const failures: string[] = [];
			let retries: RetriedGets | undefined;
			const allowedConsole: UrlMatcher[] = [];
			const allowedRequestFailures: Array<{
				url: UrlMatcher;
				error?: UrlMatcher;
			}> = [];
			const allowedResponseFailures: UrlMatcher[] = [];
			const apiRequestUrls: string[] = [];
			const apiRequestCounts = new Map<string, number>();
			const contentReadyMetrics: ContentReadyMetric[] = [];
			const navigationMetrics: NavigationMetric[] = [];
			const observedPages = new Set<Page>();

			const observePage = (target: Page) => {
				if (observedPages.has(target)) {
					return;
				}
				observedPages.add(target);
				const eventStreams = new WeakSet<Request>();
				let isClosing = false;
				let isNavigating = false;
				target.on("console", (message) => {
					if (message.type() !== "error" && message.type() !== "warning") {
						return;
					}
					const text = message.text();
					const isLifecycleNetworkChange =
						isNavigating && text.includes("ERR_NETWORK_CHANGED");
					if (!isLifecycleNetworkChange && !matches(text, allowedConsole)) {
						failures.push(`console ${message.type()}: ${text}`);
					}
				});
				target.on("pageerror", (error) => {
					failures.push(`pageerror: ${error.stack ?? error.message}`);
				});
				const isMainFrameNavigation = (request: Request) =>
					request.isNavigationRequest() &&
					request.frame() === target.mainFrame();
				target.on("request", (request) => {
					if (isMainFrameNavigation(request)) {
						isNavigating = true;
					}
					const url = new URL(request.url());
					if (!url.pathname.startsWith("/api/")) {
						return;
					}
					if (
						retries &&
						target === page &&
						request.frame() === page.mainFrame()
					)
						retries.start(request);
					apiRequestUrls.push(request.url());
					const key = `${request.method()} ${url.pathname}`;
					apiRequestCounts.set(key, (apiRequestCounts.get(key) ?? 0) + 1);
				});
				target.on("requestfinished", (request) => {
					if (target === page)
						retries?.finish(request, request.existingResponse()?.ok() === true);
				});
				target.on("requestfailed", (request) => {
					const errorText = request.failure()?.errorText ?? null;
					// Browser navigation and page close legitimately abort both long-lived
					// streams and ordinary in-flight fetches. Keep aborts during an
					// otherwise stable page as a test failure.
					const isLifecycleRequestAbort =
						(isNavigating || isClosing) &&
						(errorText?.includes("ERR_ABORTED") ||
							errorText?.includes("ERR_NETWORK_CHANGED"));
					if (
						!isLifecycleRequestAbort &&
						// Disposing a subscription aborts its ongoing, successful SSE response.
						!(eventStreams.has(request) && errorText === "net::ERR_ABORTED") &&
						!retries?.deferAbort(request, errorText) &&
						!allowedRequestFailures.some(
							(allowed) =>
								matches(request.url(), [allowed.url]) &&
								(allowed.error === undefined ||
									matches(errorText ?? "", [allowed.error])),
						)
					) {
						failures.push(
							`request failed: ${request.url()} ${errorText ?? ""}`,
						);
					}
					// A failed top-level navigation never emits load. Without resetting
					// here, later stable-page aborts would be incorrectly ignored.
					if (isMainFrameNavigation(request)) {
						isNavigating = false;
					}
				});
				target.on("response", (response) => {
					if (
						response.ok() &&
						response
							.headers()
							["content-type"]?.startsWith("text/event-stream") &&
						/^\/api\/(jobs|imports|sources\/[^/]+)\/events$/.test(
							new URL(response.url()).pathname,
						)
					) {
						eventStreams.add(response.request());
					}
					if (
						response.url().includes("/api/") &&
						response.status() >= 400 &&
						!matches(response.url(), allowedResponseFailures)
					) {
						failures.push(
							`server response ${response.status()}: ${response.url()}`,
						);
					}
				});
				target.on("load", () => {
					isNavigating = false;
				});
				target.on("close", () => {
					isClosing = true;
				});
			};

			observePage(page);
			for (const existingPage of context.pages()) {
				observePage(existingPage);
			}
			const handleNewPage = (newPage: Page) => observePage(newPage);
			context.on("page", handleNewPage);

			try {
				await use({
					allowConsole: (matcher) => allowedConsole.push(matcher),
					allowRequestFailure: (matcher, errorMatcher) =>
						allowedRequestFailures.push({ url: matcher, error: errorMatcher }),
					allowRetriedGet: (route) =>
						(retries ??= new RetriedGets()).allow(route),
					allowResponseFailure: (matcher) =>
						allowedResponseFailures.push(matcher),
					apiRequestCount: (matcher) =>
						apiRequestUrls.filter((url) => matches(url, [matcher])).length,
					apiRequestCountPathSince: (checkpoint, pathname) =>
						apiRequestUrls
							.slice(checkpoint)
							.filter((requestUrl) => new URL(requestUrl).pathname === pathname)
							.length,
					apiRequests: () => apiRequestUrls,
					recordContentReady: (label, elapsedMs) => {
						contentReadyMetrics.push({ label, elapsedMs });
					},
					recordNavigation: (label, elapsedMs, requestCheckpoint) => {
						contentReadyMetrics.push({ label, elapsedMs });
						const requestSummary = summarizeRequests(
							apiRequestUrls.slice(requestCheckpoint),
						);
						navigationMetrics.push({
							label,
							elapsedMs,
							...requestSummary,
						});
					},
					requestCheckpoint: () => apiRequestUrls.length,
				});
			} finally {
				context.off("page", handleNewPage);
				const performanceMetrics: BrowserPerformanceMetric[] = [];

				for (const observedPage of observedPages) {
					if (observedPage.isClosed()) {
						continue;
					}
					try {
						performanceMetrics.push(await collectPagePerformance(observedPage));
					} catch {
						// A page can finish closing between isClosed() and evaluate().
					}
					try {
						await expectRouteHealthy(observedPage);
					} catch (error) {
						failures.push(
							`route health (${observedPage.url()}): ${
								error instanceof Error ? error.message : String(error)
							}`,
						);
					}
				}

				await testInfo.attach("browser-request-metrics", {
					body: JSON.stringify(
						{
							apiRequestCount: apiRequestUrls.length,
							duplicateApiRequests: [...apiRequestCounts.entries()]
								.filter(([, count]) => count > 1)
								.map(([request, count]) => ({ request, count })),
						},
						null,
						2,
					),
					contentType: "application/json",
				});
				await testInfo.attach("browser-performance-metrics", {
					body: JSON.stringify(performanceMetrics, null, 2),
					contentType: "application/json",
				});
				await testInfo.attach("browser-content-ready-metrics", {
					body: JSON.stringify(contentReadyMetrics, null, 2),
					contentType: "application/json",
				});
				await testInfo.attach("browser-navigation-metrics", {
					body: JSON.stringify(navigationMetrics, null, 2),
					contentType: "application/json",
				});

				if (retries) failures.push(...retries.unrecovered());
				if (failures.length > 0) {
					await testInfo.attach("browser-diagnostics", {
						body: failures.join("\n"),
						contentType: "text/plain",
					});
				}
				expect(failures).toEqual([]);
			}
		},
		{ auto: true },
	],
});

export { expect } from "@playwright/test";
