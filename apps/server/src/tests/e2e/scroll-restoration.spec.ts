import type { Page } from "./support/browser";
import { apiPathPattern, apiRequestMatches, apiRoute } from "./support/api";
import { E2E_SOURCE_ID, E2E_SOURCE_NAME } from "./support/fixture";
import {
	type BrowserHealth,
	expect,
	test,
	waitForAppHydration,
} from "./support/test";

const searchEndpoint = apiPathPattern("media/search");

function searchPageKey(postData: string | null): string | undefined {
	if (!postData) return;
	const { params } = JSON.parse(postData) as {
		params?: { cursor?: { id: string }; offset?: number };
	};
	if (!params) return;
	return params.cursor?.id ?? String(params.offset ?? 0);
}

async function verifyRestoredScrollerDuringFastPageFetch(
	page: Page,
	browserHealth: BrowserHealth,
	entryPath: string,
	heading: string,
	scrollerSelector: string,
	returnMethod: "browser" | "ui",
): Promise<void> {
	await page.setViewportSize({ width: 1280, height: 633 });

	let delaySearchRequests = false;
	const requestedPages = new Set<string>();
	let delayedNextPageRequestCount = 0;
	let delayedNextPageRequestHeld = false;
	let releaseDelayedNextPageRequest: () => void = () => {};
	const delayedNextPageRequest = new Promise<void>((resolve) => {
		releaseDelayedNextPageRequest = resolve;
	});
	await page.addInitScript(() => {
		sessionStorage.removeItem("solid-imager:search-state:current-all");
		sessionStorage.removeItem("solid-imager:search-scroll:current-all");
		sessionStorage.removeItem("solid-imager:media-return");
	});
	await page.route(searchEndpoint, async (route) => {
		if (route.request().method() === "POST") {
			const key = searchPageKey(route.request().postData());
			const isBeyondLoadedPages =
				key !== undefined && key !== "0" && !requestedPages.has(key);
			if (key !== undefined) requestedPages.add(key);
			const shouldHoldRequest =
				isBeyondLoadedPages &&
				delaySearchRequests &&
				!delayedNextPageRequestHeld;
			if (shouldHoldRequest) {
				delayedNextPageRequestHeld = true;
				delayedNextPageRequestCount += 1;
				const response = await route.fetch();
				const responseBody = await response.body();
				const responseHeaders = response.headers();
				const responseStatus = response.status();
				// The test releases this only after verifying the mounted grid
				// and scroll position while this exact request is in flight.
				await delayedNextPageRequest;
				await route.fulfill({
					body: responseBody,
					headers: responseHeaders,
					status: responseStatus,
				});
				return;
			}
		}
		await route.continue();
	});

	await page.goto(entryPath);
	await waitForAppHydration(page);
	await expect(
		page.getByRole("main").getByRole("navigation").getByText(heading, {
			exact: true,
		}),
	).toBeVisible();

	const scroller = page.locator(scrollerSelector);
	await expect(scroller.locator("[data-media-id]").first()).toBeVisible();
	// Chromium cancels image downloads when fast scrolling unmounts their
	// virtual rows. Check the actual thumbnail on return below.
	browserHealth.allowRequestFailure(
		apiPathPattern("media/getThumbnail"),
		"net::ERR_ABORTED",
	);
	await expect
		.poll(() => scroller.evaluate((element) => element.scrollHeight))
		.toBeGreaterThan(2000);
	await scroller.hover();
	await page.mouse.wheel(0, 1500);
	await expect
		.poll(() => scroller.evaluate((element) => element.scrollTop))
		.toBeGreaterThan(1000);
	await page.waitForTimeout(300);
	await expect
		.poll(() => scroller.evaluate((element) => element.scrollTop))
		.toBeGreaterThan(1000);

	const mediaId = await scroller.evaluate((element) => {
		const bounds = element.getBoundingClientRect();
		return [...element.querySelectorAll<HTMLElement>("[data-media-id]")].find(
			(item) => {
				const itemBounds = item.getBoundingClientRect();
				return itemBounds.bottom > bounds.top && itemBounds.top < bounds.bottom;
			},
		)?.dataset.mediaId;
	});
	expect(mediaId).toBeDefined();
	if (!mediaId) throw new Error("A visible media item was not found");
	// Returning to the collection can discard a refresh of the detail being left.
	browserHealth.allowRequestFailure(
		`/media/${mediaId}/details`,
		"net::ERR_ABORTED",
	);
	const mediaFileName = await page
		.locator(`[data-media-id="${mediaId}"] img`)
		.getAttribute("alt");
	expect(mediaFileName).toBeTruthy();
	if (!mediaFileName)
		throw new Error("The visible media item has no file name");

	const mediaLink = page.locator(`[data-media-id="${mediaId}"]`);
	// Finish recording the detail visit before leaving it. The next request
	// deliberately held open by this test should be the collection page fetch.
	await Promise.all([
		page.waitForEvent("requestfinished", apiRequestMatches("media/recordView")),
		mediaLink.press("Enter"),
	]);
	await expect(page).toHaveURL(/\/sources\/[^/]+\/[^/]+$/);
	await expect(
		page.getByRole("heading", { name: mediaFileName, exact: true }),
	).toBeVisible();

	const loadedPagesBeforeReturn = new Set(requestedPages);
	delaySearchRequests = true;
	if (returnMethod === "browser") {
		await page.goBack();
	} else {
		await page.getByRole("button", { name: "一覧に戻る", exact: true }).click();
	}
	await expect.poll(() => new URL(page.url()).pathname).toBe(entryPath);
	await waitForAppHydration(page);
	await expect(scroller.locator("[data-media-id]").first()).toBeVisible();
	await expect(mediaLink).toBeInViewport();
	await expect
		.poll(() =>
			mediaLink
				.locator("img")
				.evaluate((img: HTMLImageElement) => img.naturalWidth),
		)
		.toBeGreaterThan(0);
	await expect
		.poll(() => scroller.evaluate((element) => element.scrollTop))
		.toBeGreaterThan(1000);
	await page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
			}),
	);

	await page.evaluate((selector) => {
		const main = document.querySelector("#main-content");
		const initialScroller = document.querySelector<HTMLElement>(selector);
		if (!main || !initialScroller) {
			throw new Error("workspace media scroll containers were not found");
		}

		const probe = {
			initialMain: main,
			initialScroller,
			removedSections: 0,
			scrollTops: [] as number[],
		};
		const observer = new MutationObserver((records) => {
			for (const record of records) {
				if (record.target !== main) continue;
				probe.removedSections += [...record.removedNodes].filter(
					(node) => node instanceof HTMLElement && node.tagName === "SECTION",
				).length;
			}
		});
		observer.observe(main, { childList: true });
		window.addEventListener(
			"scroll",
			(event) => {
				if (event.target instanceof HTMLElement) {
					probe.scrollTops.push(event.target.scrollTop);
				}
			},
			true,
		);
		Object.assign(window, { __workspaceScrollProbe: probe });
	}, scrollerSelector);

	const heightBeforeFetch = await scroller.evaluate(
		(element) => element.scrollHeight,
	);
	const nextPageResponsePromise = page.waitForResponse(
		(response) => {
			const key = searchPageKey(response.request().postData());
			return (
				apiRoute("media/search")(new URL(response.url())) &&
				key !== undefined &&
				key !== "0" &&
				!loadedPagesBeforeReturn.has(key)
			);
		},
		{ timeout: 30_000 },
	);
	await scroller.hover();
	await scroller.evaluate((element) => {
		element.scrollTop = element.scrollHeight;
		element.dispatchEvent(new Event("scroll"));
	});
	await expect.poll(() => delayedNextPageRequestCount).toBeGreaterThan(0);
	await page.waitForTimeout(100);

	const probeDuringFetch = await page.evaluate((selector) => {
		const probe = (
			window as Window & {
				__workspaceScrollProbe?: {
					initialMain: Element;
					initialScroller: Element;
					removedSections: number;
					scrollTops: number[];
				};
			}
		).__workspaceScrollProbe;
		const currentScroller = document.querySelector(selector);
		return {
			scrollEventCount: probe?.scrollTops.length ?? 0,
			removedSections: probe?.removedSections ?? -1,
			mainWasReplaced:
				probe?.initialMain !== document.querySelector("#main-content"),
			scrollerWasReplaced: probe?.initialScroller !== currentScroller,
			minObservedScrollTop: probe?.scrollTops.length
				? Math.min(...probe.scrollTops)
				: -1,
			finalScrollTop:
				currentScroller instanceof HTMLElement ? currentScroller.scrollTop : -1,
		};
	}, scrollerSelector);

	expect(probeDuringFetch.removedSections).toBe(0);
	expect(probeDuringFetch.scrollEventCount).toBeGreaterThan(0);
	expect(probeDuringFetch.mainWasReplaced).toBe(false);
	expect(probeDuringFetch.scrollerWasReplaced).toBe(false);
	expect(probeDuringFetch.minObservedScrollTop).toBeGreaterThan(0);
	expect(probeDuringFetch.finalScrollTop).toBeGreaterThan(1000);

	releaseDelayedNextPageRequest();
	const nextPageResponse = await nextPageResponsePromise;
	expect(nextPageResponse.status()).toBe(200);
	await expect
		.poll(() => scroller.evaluate((element) => element.scrollHeight), {
			timeout: 10_000,
		})
		.toBeGreaterThan(heightBeforeFetch);
	const probeAfterFetch = await page.evaluate((selector) => {
		const probe = (
			window as Window & {
				__workspaceScrollProbe?: {
					initialMain: Element;
					initialScroller: Element;
					removedSections: number;
				};
			}
		).__workspaceScrollProbe;
		const currentScroller = document.querySelector(selector);
		return {
			removedSections: probe?.removedSections ?? -1,
			mainWasReplaced:
				probe?.initialMain !== document.querySelector("#main-content"),
			scrollerWasReplaced: probe?.initialScroller !== currentScroller,
			finalScrollTop:
				currentScroller instanceof HTMLElement ? currentScroller.scrollTop : -1,
		};
	}, scrollerSelector);
	expect(probeAfterFetch.removedSections).toBe(0);
	expect(probeAfterFetch.mainWasReplaced).toBe(false);
	expect(probeAfterFetch.scrollerWasReplaced).toBe(false);
	expect(probeAfterFetch.finalScrollTop).toBeGreaterThan(1000);
}

test("virtual thumbnails keep an overlapping row and defer images in new rows", async ({
	page,
	browserHealth,
}) => {
	browserHealth.allowRequestFailure(
		apiPathPattern("media/getThumbnail"),
		"net::ERR_ABORTED",
	);
	await page.goto("/search");
	await waitForAppHydration(page);
	const scroller = page.locator('[data-media-scroll="search"]');
	await expect(
		scroller.locator(".virtualized-media-row img").first(),
	).toBeVisible();

	const result = await scroller.evaluate(async (element) => {
		const rows = () =>
			Array.from(element.querySelectorAll(".virtualized-media-row"));
		const initialRows = rows();
		const keptImage = initialRows[1]?.querySelector("img");
		if (!keptImage) throw new Error("Expected an overlapping thumbnail");
		const frame = () =>
			new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
		const stride = initialRows[0].getBoundingClientRect().height + 12;
		const previousTop = element.scrollTop;
		element.scrollTop = previousTop + stride;
		let mountedRowWasDeferred = false;
		for (let frameIndex = 0; frameIndex < 8; frameIndex++) {
			await frame();
			const added = rows().filter((row) => !initialRows.includes(row));
			if (added.length) {
				mountedRowWasDeferred = added.some((row) => !row.querySelector("img"));
				break;
			}
		}
		return { keptImage: keptImage.isConnected, mountedRowWasDeferred };
	});
	expect(result).toEqual({ keptImage: true, mountedRowWasDeferred: true });
	await expect
		.poll(() =>
			scroller.evaluate((element) => {
				const bounds = element.getBoundingClientRect();
				const visible = Array.from(
					element.querySelectorAll("[data-media-id]"),
				).filter((tile) => {
					const tileBounds = tile.getBoundingClientRect();
					return (
						tileBounds.top < bounds.bottom - 2 &&
						tileBounds.bottom > bounds.top + 2
					);
				});
				return (
					visible.length > 0 &&
					visible.every((tile) => {
						const image = tile.querySelector("img");
						return image && image.naturalWidth > 0;
					})
				);
			}),
		)
		.toBe(true);
});

const restorationCases = [
	{
		name: "search",
		returnMethod: "browser",
		linkName: /^ライブラリ$/,
		entryPath: "/search",
		heading: "すべてのメディア",
		scrollerSelector: '[data-media-scroll="search"]',
	},
	{
		name: "source media",
		returnMethod: "ui",
		linkName: new RegExp(`^${E2E_SOURCE_NAME}`),
		entryPath: `/sources/${E2E_SOURCE_ID}`,
		heading: E2E_SOURCE_NAME,
		scrollerSelector: `[data-media-scroll="${E2E_SOURCE_ID}"]`,
	},
] as const;
for (const restorationCase of restorationCases) {
	test(`${restorationCase.name} loads short nonvirtual pages and retries a failed page`, async ({
		page,
		browserHealth,
	}) => {
		const successfulOffsets: number[] = [];
		const cursorOffsets = new Map<string, number>();
		let allowRetry = false;
		browserHealth.allowResponseFailure(apiPathPattern("media/search"));
		browserHealth.allowConsole(
			"Failed to load resource: the server responded with a status of 503",
		);
		await page.route(searchEndpoint, async (route) => {
			const body = route.request().postDataJSON();
			const params = body.params;
			const offset =
				(params.cursor && cursorOffsets.get(params.cursor.id)) ??
				params.offset ??
				0;
			if (offset === 4 && !allowRetry) {
				await route.fulfill({ status: 503, body: "Unavailable" });
				return;
			}
			successfulOffsets.push(offset);
			const response = await route.fetch({
				postData: {
					...body,
					params: {
						...params,
						// Background jobs can change the date order between pages.
						sort: "name",
						order: "asc",
						limit: Math.max(1, Math.min(4, 9 - offset)),
					},
				},
			});
			const results = await response.json();
			const nextOffset = offset + results.media.length;
			const nextCursor =
				nextOffset < 9 && results.nextCursor
					? { ...results.nextCursor, total: 9 }
					: null;
			if (nextCursor) cursorOffsets.set(nextCursor.id, nextOffset);
			await route.fulfill({
				response,
				json: { ...results, total: 9, nextCursor },
			});
		});
		// The intercepted first page must come from client-side navigation.
		await page.goto("/about");
		await waitForAppHydration(page);
		await page.getByRole("link", { name: restorationCase.linkName }).click();
		const scroller = page.locator(restorationCase.scrollerSelector);
		const tiles = scroller.locator("[data-media-grid] [data-media-id]");
		await expect(tiles).toHaveCount(4);
		const retry = scroller.getByRole("button", {
			name: "追加の読み込みを再試行",
		});
		await expect(retry).toBeVisible();
		allowRetry = true;
		await retry.click();
		await expect(tiles).toHaveCount(9);
		await expect(scroller.getByTestId("media-load-more-sentinel")).toBeEmpty();
		expect(successfulOffsets).toEqual([0, 4, 8]);
	});
	// Exercise both return paths against the shared virtual grid.
	const { returnMethod } = restorationCase;
	test(`${restorationCase.name} keeps its restored scroller mounted during a fast page fetch via ${returnMethod} back`, async ({
		page,
		browserHealth,
	}) => {
		// Fast Back disposes the detail subscription and pending recommendations.
		for (const operation of ["jobs/events", "media/getRelated"]) {
			browserHealth.allowRequestFailure(
				apiPathPattern(operation),
				"net::ERR_ABORTED",
			);
		}
		await verifyRestoredScrollerDuringFastPageFetch(
			page,
			browserHealth,
			restorationCase.entryPath,
			restorationCase.heading,
			restorationCase.scrollerSelector,
			returnMethod,
		);
	});
}
