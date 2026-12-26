import { mediaSearchRequestSchema } from "@solid-imager/core/media";
import {
	captureSearchSnapshotResponseSchema,
	defaultState,
} from "@solid-imager/core/search";
import { apiRequest } from "./support/api";
import {
	E2E_PRIMARY_FILE_NAME,
	E2E_PRIMARY_MEDIA_ID,
	E2E_SIMILAR_FILE_NAME,
	E2E_SIMILAR_MEDIA_ID,
	sourcePath,
} from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

const searchEndpoint = "/api/media/search";
const snapshotEndpoint = "/api/search-snapshots";

for (const [name, path] of [
	["library", "/search"],
	["source", sourcePath()],
] as const) {
	test(`${name} renders default and saved results in the document and reuses them after hydration`, async ({
		baseURL,
		browser,
		browserHealth,
		page,
	}) => {
		const response = await apiRequest(page.request, "searchSnapshots/capture", {
			state: { ...defaultState, searchQuery: E2E_PRIMARY_FILE_NAME },
		});
		await expect(response).toBeOK();
		const { id } = captureSearchSnapshotResponseSchema.assert(
			await response.json(),
		);
		const savedPath = `${path}?search=${id}`;
		const primary = `#main-content [data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`;
		const other = `#main-content [data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`;

		// Cursor requests can prefetch later pages even when the first page is
		// reused from the document.
		let firstPageRequests = 0;
		page.on("request", (request) => {
			if (new URL(request.url()).pathname !== searchEndpoint) return;
			const params = mediaSearchRequestSchema.assert(
				request.postDataJSON()?.params,
			);
			if (!params.cursor) firstPageRequests += 1;
		});

		const noScripts = await browser.newContext({
			baseURL,
			javaScriptEnabled: false,
			viewport: { width: 1600, height: 900 },
		});
		try {
			const document = await noScripts.newPage();
			const inspector = document.getByRole("complementary", {
				name: "選択中のメディア",
			});
			await document.goto(path);
			await expect(document.locator("body")).toHaveCSS("color-scheme", "light");
			await expect(document.locator(primary)).toBeVisible();
			await expect(document.locator(other)).toBeVisible();
			await expect(inspector).toBeVisible();
			await document.goto(savedPath);
			await expect(document.locator(primary)).toBeVisible();
			await expect(document.locator(other)).toHaveCount(0);
			await expect(
				inspector.getByRole("heading", { name: E2E_PRIMARY_FILE_NAME }),
			).toBeVisible();
			await expect(
				document.getByRole("button", {
					name: `name:${E2E_PRIMARY_FILE_NAME}を解除`,
				}),
			).toBeVisible();
			await document.setViewportSize({ width: 1440, height: 900 });
			await expect(inspector).toBeHidden();
			await expect(document.locator(primary)).toBeVisible();
		} finally {
			await noScripts.close();
		}

		await page.goto(path);
		await waitForAppHydration(page);
		await expect(page.locator(primary)).toBeVisible();
		await expect(page).toHaveURL(/\?search=[0-9a-f-]{36}$/);
		expect(firstPageRequests).toBe(0);

		for (const navigate of [() => page.goto(savedPath), () => page.reload()]) {
			const checkpoint = browserHealth.requestCheckpoint();
			await navigate();
			await waitForAppHydration(page);
			await page.waitForFunction(
				(snapshotId) => history.state?.searchSnapshot?.id === snapshotId,
				id,
			);
			await expect(page.locator(primary)).toBeVisible();
			await expect(page.locator(other)).toHaveCount(0);
			expect(firstPageRequests).toBe(0);
			expect(
				browserHealth.apiRequestCountPathSince(
					checkpoint,
					`${snapshotEndpoint}/${id}`,
				),
			).toBe(0);
		}
	});
}

test("hydration keeps a decoded server thumbnail visible without replaying its reveal", async ({
	page,
}) => {
	const scripts = Promise.withResolvers<void>();
	await page.route("**/*", async (route) => {
		if (route.request().resourceType() === "script") await scripts.promise;
		await route.fallback();
	});
	const first = page.locator("#main-content [data-media-id] img").first();
	try {
		await page.goto("/search", { waitUntil: "commit" });
		await expect(first).toBeVisible();
		await first.evaluate((image: HTMLImageElement) => image.decode());
		await expect(page.locator("html")).toHaveAttribute(
			"data-hydrated",
			"false",
		);
	} finally {
		scripts.resolve();
	}
	await waitForAppHydration(page);
	await expect(first).toBeVisible();
	await expect(first).not.toHaveAttribute("data-revealed");
});

test("a direct library visit hydrates the visible grid and accepts a new search", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/search");
	await waitForAppHydration(page);
	const grid = page.locator('[data-media-scroll="search"]');
	// The static document has only 36 tiles. A detached client grid can fetch
	// more pages successfully without ever updating this visible scroller.
	await expect
		.poll(() =>
			grid.evaluate((el) => {
				el.scrollTop = 1200;
				return el.scrollTop;
			}),
		)
		.toBeGreaterThan(1000);
	const input = page.getByRole("combobox", {
		name: "メディアを検索",
		exact: true,
	});
	await input.fill(E2E_SIMILAR_FILE_NAME);
	await input.press("Enter");
	await expect(grid.locator("[data-media-id]")).toHaveCount(1);
	await expect(
		grid.locator(`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"] img`),
	).toBeVisible();
});

test("library loads filter suggestions on first search focus", async ({
	page,
}) => {
	const endpoints = [
		"/api/authors",
		"/api/characters",
		"/api/ips",
		"/api/projects",
	];
	const requested = new Set<string>();
	page.on("request", (request) => {
		const path = new URL(request.url()).pathname;
		if (endpoints.includes(path)) requested.add(path);
	});

	await page.goto("/search");
	await waitForAppHydration(page);
	const input = page.getByRole("combobox", {
		name: "メディアを検索",
		exact: true,
	});
	await expect(input).toBeVisible();
	expect(requested.size).toBe(0);

	await input.focus();
	await expect.poll(() => [...requested].sort()).toEqual(endpoints);
});
