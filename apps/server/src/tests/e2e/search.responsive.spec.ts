import { openLibraryWithPrefetch } from "./support/library";
import type { Page } from "./support/browser";
import { apiPathPattern, apiRequest } from "./support/api";
import { expectDomPreserved } from "./support/dom";
import { E2E_PRIMARY_FILE_NAME, sourcePath } from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
	const overflow = await page.evaluate(
		() =>
			document.documentElement.scrollWidth -
			document.documentElement.clientWidth,
	);
	expect(overflow).toBeLessThanOrEqual(1);
}

test("loads a preset without optional settings in the source list", async ({
	page,
	client: request,
	testInfo,
}) => {
	const presetName = `E2E preset ${testInfo.project.name}`;
	const response = await apiRequest(request, "presets/create", {
		name: presetName,
		value: { type: "group", operator: "and", children: [] },
	});
	expect(response.ok(), await response.text()).toBe(true);
	const { id } = await response.json();

	try {
		await page.goto(sourcePath());
		await waitForAppHydration(page);
		await page.getByRole("button", { name: /^検索フィルター、/ }).click();
		const filters = page.getByRole("dialog", { name: "検索フィルター" });
		await filters
			.getByRole("combobox", { name: "プリセットを選択..." })
			.click();
		await expect(page.getByRole("option", { name: presetName })).toBeVisible();
	} finally {
		await apiRequest(request, "presets/delete", { id });
	}
});

test("keeps search filters available when presets fail to load", async ({
	page,
	browserHealth,
}) => {
	const presetsEndpoint = apiPathPattern("presets/list");
	const releaseFailure = Promise.withResolvers<void>();
	browserHealth.allowResponseFailure(presetsEndpoint);
	browserHealth.allowRequestFailure(presetsEndpoint, "net::ERR_ABORTED");
	browserHealth.allowConsole(
		"Failed to load resource: the server responded with a status of 503",
	);
	await page.route(
		presetsEndpoint,
		async (route) => {
			await releaseFailure.promise;
			await route.fulfill({
				status: 503,
				contentType: "text/plain",
				body: "Service Unavailable",
			});
		},
		{ times: 1 },
	);
	await page.goto("/about", { waitUntil: "domcontentloaded" });
	await waitForAppHydration(page);
	const mobileMenu = page.getByRole("button", { name: "メニューを開く" });
	if (await mobileMenu.isVisible()) await mobileMenu.click();
	await openLibraryWithPrefetch(page);
	await expect(page).toHaveURL((url) => url.pathname === "/search");
	const filterButton = page.getByRole("button", { name: /^検索フィルター、/ });
	await filterButton.click();
	const filters = page.getByRole("dialog", { name: "検索フィルター" });
	const status = filters.getByRole("status");
	const filename = filters.getByRole("textbox", { name: "ファイル名検索" });
	const presets = filters.getByRole("combobox", {
		name: "プリセットを選択...",
	});
	try {
		await expect(
			filters.getByText("読み込み中...", { exact: true }),
		).toBeVisible();
		await expect(status).toHaveText("");
		await filename.fill(E2E_PRIMARY_FILE_NAME);
		await expectDomPreserved({ status, filename }, async () => {
			releaseFailure.resolve();
			await expect(status).toHaveText("プリセットを取得できませんでした");
			await expect(status).toBeVisible();
			await expect(filename).toBeFocused();
			await expect(filename).toHaveValue(E2E_PRIMARY_FILE_NAME);
		});
	} finally {
		releaseFailure.resolve();
	}

	await expect(filterButton).toHaveAttribute(
		"aria-label",
		"検索フィルター、1件の条件",
	);
	expect(browserHealth.apiRequestCount(presetsEndpoint)).toBe(1);
	await expectDomPreserved({ status, filename }, async () => {
		await Promise.all([
			page.waitForResponse(
				(response) => presetsEndpoint.test(response.url()) && response.ok(),
			),
			filters.getByRole("button", { name: "再試行" }).click(),
		]);
		await expect(presets).toBeVisible();
		await expect(status).toHaveText("");
		await expect(filename).toHaveValue(E2E_PRIMARY_FILE_NAME);
	});
	await filters.getByRole("button", { name: "適用", exact: true }).click();
	await expect(filters).toBeHidden();
	await expect(page.getByText("1件", { exact: true })).toBeVisible();
	await page.reload({ waitUntil: "domcontentloaded" });
	await waitForAppHydration(page);
	await filterButton.click();
	await expect(presets).toBeVisible();
});

test("search keeps controls usable without horizontal overflow @390 @768", async ({
	page,
	browserHealth,
	testInfo,
}) => {
	const checkpoint = browserHealth.requestCheckpoint();
	const tagRequests = () =>
		browserHealth.apiRequestCountPathSince(checkpoint, "/api/tags");
	await page.goto("/search");
	const primaryResult = page.getByRole("link", {
		name: new RegExp(E2E_PRIMARY_FILE_NAME),
	});
	await expect(primaryResult).toBeVisible();
	await expect(
		page.getByRole("combobox", { name: "メディアを検索", exact: true }),
	).toBeVisible();
	await expectNoHorizontalOverflow(page);
	await waitForAppHydration(page);

	if (testInfo.project.name === "responsive-768") {
		await page.setViewportSize({ width: 768, height: 480 });
	}
	const filterButton = page.getByRole("button", { name: /^検索フィルター、/ });
	expect(tagRequests()).toBe(0);
	await filterButton.click();
	await expect.poll(tagRequests).toBe(1);
	const filterDialog = page.getByRole("dialog", {
		name: "検索フィルター",
		exact: true,
	});
	await expect(filterDialog).toBeVisible();
	const fileNameInput = filterDialog.getByRole("textbox", {
		name: "ファイル名検索",
		exact: true,
	});
	await expect(fileNameInput).toBeInViewport();
	const tagInput = filterDialog.getByRole("combobox", {
		name: "タグ (すべて含む)",
		exact: true,
	});
	if (testInfo.project.name === "responsive-768") {
		await tagInput.scrollIntoViewIfNeeded();
	}
	await expect(tagInput).toBeInViewport();
	if (testInfo.project.name === "responsive-390") {
		await expect(
			filterDialog.getByRole("combobox", { name: "IP", exact: true }),
		).toBeInViewport();
		await expect(
			filterDialog.getByRole("combobox", {
				name: "キャラクター",
				exact: true,
			}),
		).toBeInViewport();
		// w-viewport-gutter reserves 1rem on each side.
		await expect(filterDialog).toHaveCSS("width", "358px");
	}
	await expect(
		filterDialog.getByRole("textbox", {
			name: "自然言語検索（EmbeddingGemma 2）",
		}),
	).toBeHidden();
	await expect(filterDialog.getByText("ソート", { exact: true })).toHaveCount(
		0,
	);
	await fileNameInput.fill(E2E_PRIMARY_FILE_NAME);
	const applyFilters = filterDialog.getByRole("button", {
		name: "適用",
		exact: true,
	});
	await applyFilters.click();
	await expect(filterDialog).toBeHidden();
	await expect(page.getByText("1件", { exact: true })).toBeVisible();
	await expect(primaryResult).toBeVisible();

	// Filters share state with the search bar. Closing preserves the applied condition.
	await filterButton.click();
	await expect(fileNameInput).toHaveValue(E2E_PRIMARY_FILE_NAME);
	await page.keyboard.press("Escape");
	await expect(filterDialog).toBeHidden();
	await expect(filterButton).toBeFocused();
	await filterButton.click();
	await expect(fileNameInput).toHaveValue(E2E_PRIMARY_FILE_NAME);
	await filterDialog
		.getByRole("button", { name: "すべて解除", exact: true })
		.click();
	await expect(fileNameInput).toHaveValue("");

	const lastFilter = filterDialog.getByRole("combobox", {
		name: "プロジェクト",
		exact: true,
	});
	await lastFilter.scrollIntoViewIfNeeded();
	await expect(lastFilter).toBeInViewport();
	await lastFilter.focus();
	await expect(lastFilter).toBeFocused();
	// Leave the combobox's suggestions before activating the footer.
	await lastFilter.press("Tab");
	await expect(applyFilters).toBeInViewport();
	await expectNoHorizontalOverflow(page);
	await applyFilters.click();
	await expect(filterDialog).toBeHidden();
	await expect
		.poll(async () =>
			Number(
				(await page.getByText(/^[\d,]+件$/).textContent())?.replace(
					/[^\d]/g,
					"",
				),
			),
		)
		.toBeGreaterThan(1);
	await expect(primaryResult).toBeVisible();
	await expectNoHorizontalOverflow(page);
});
