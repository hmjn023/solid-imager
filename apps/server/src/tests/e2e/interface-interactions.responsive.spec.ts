import type { Page } from "@playwright/test";
import { apiPathPattern, apiRequestMatches } from "./support/api";
import { expectDomPreserved } from "./support/dom";
import {
	E2E_PRIMARY_FILE_NAME,
	E2E_PRIMARY_MEDIA_ID,
	E2E_SIMILAR_FILE_NAME,
	E2E_SIMILAR_MEDIA_ID,
	E2E_SOURCE_ID,
} from "./support/fixture";
import { openPrimarySearch } from "./support/library";
import { selectSettingsCategory } from "./support/settings-navigation";
import { expect, test, waitForAppHydration } from "./support/test";

const searchPath = "/search";
const sourcePath = `/sources/${E2E_SOURCE_ID}`;
const mediaPath = (mediaId: string) => `${sourcePath}/${mediaId}`;

async function openSearch(page: Page): Promise<void> {
	await page.goto(searchPath);
	await waitForAppHydration(page);
	await expect(page.locator("[data-media-id]").first()).toBeVisible();
}

test(
	"Workspace command palette opens from the keyboard and restores focus",
	{
		tag: "@desktop-only",
	},
	async ({ page }) => {
		await openSearch(page);

		const origin = page.getByRole("button", {
			name: "クイック操作",
			exact: true,
		});
		await expect(origin).toBeVisible();
		await origin.focus();
		await expect(origin).toBeFocused();

		await page.keyboard.press("ControlOrMeta+KeyK");
		const palette = page.getByRole("dialog", { name: "クイック操作" });
		await expect(palette).toBeVisible();
		await expect(palette.getByPlaceholder("操作を検索...")).toBeFocused();

		const items = palette.getByRole("option");
		await expect(items.first()).toHaveAttribute("aria-selected", "true");
		await page.keyboard.press("ArrowUp");
		await expect(items.last()).toHaveAttribute("aria-selected", "true");
		await page.keyboard.press("ArrowDown");
		await expect(items.first()).toHaveAttribute("aria-selected", "true");

		await page.keyboard.press("Escape");
		await expect(palette).toBeHidden();
		await expect(origin).toBeFocused();
	},
);

for (const reducedMotion of ["no-preference", "reduce"] as const) {
	test(
		`Workspace command palette hands off focus to another dialog (${reducedMotion})`,
		{ tag: "@desktop-only" },
		async ({ page }) => {
			await page.emulateMedia({ reducedMotion });
			await openSearch(page);
			const origin = page.getByRole("combobox", {
				name: "メディアを検索",
				exact: true,
			});
			await origin.focus();
			const palette = page.getByRole("dialog", { name: "クイック操作" });
			const commandInput = palette.getByRole("combobox", {
				name: "クイック操作を検索",
			});

			for (const [action, title] of [
				["メディアソースを追加", "ソースを追加"],
				["キーボードショートカット", "キーボードショートカット"],
			]) {
				await page.keyboard.press("ControlOrMeta+KeyK");
				await expect(commandInput).toBeFocused();
				await commandInput.fill(action);
				await expect(
					palette.getByRole("option", { name: action }),
				).toHaveAttribute("aria-selected", "true");
				await commandInput.press("Enter");

				const destination = page.getByRole("dialog", { name: title });
				await expect(destination).toBeVisible();
				expect(
					await page
						.locator('[data-slot="dialog-backdrop"][data-ending-style]')
						.count(),
				).toBe(0);
				await expect(destination.locator(":focus")).toHaveCount(1);
				await page.keyboard.press("Escape");
				await expect(destination).toBeHidden();
				await expect(origin).toBeFocused();
			}
		},
	);
}

test(
	"Workspace slash shortcut focuses search without swallowing slash input",
	{
		tag: "@desktop-only",
	},
	async ({ page }) => {
		await openSearch(page);

		const searchInput = page.getByRole("combobox", {
			name: "メディアを検索",
			exact: true,
		});
		const filterButton = page.getByRole("button", {
			name: /検索フィルター、\d+件の条件/,
		});
		// The server-rendered toolbar is visible before its shortcuts are active.
		await expect(
			page.locator(".virtualized-media-row [data-media-id]").first(),
		).toBeVisible();
		const hint = page
			.getByRole("navigation", { name: "主要ナビゲーション" })
			.getByRole("link", { name: "ライブラリ", exact: true })
			.locator("kbd");
		await expect(hint).toBeHidden();
		await page.keyboard.down("Alt");
		try {
			await expect(hint).toBeVisible();
		} finally {
			await page.keyboard.up("Alt");
		}
		await expect(hint).toBeHidden();
		await filterButton.focus();
		await expect(filterButton).toBeFocused();

		await page.keyboard.press("/");
		await expect(searchInput).toBeFocused();

		await page.keyboard.type("e2e");
		await page.keyboard.press("/");
		await expect(searchInput).toHaveValue("e2e/");
	},
);

test(
	"Workspace source search keeps URL paste in the input context",
	{
		tag: "@desktop-only",
	},
	async ({ page }) => {
		await page.goto(sourcePath);
		await waitForAppHydration(page);

		const searchInput = page.getByRole("combobox", {
			name: "メディアを検索",
			exact: true,
		});
		await searchInput.focus();
		const pastedUrl = "https://fixture.invalid/reference.png";
		await page
			.context()
			.grantPermissions(["clipboard-read", "clipboard-write"], {
				origin: new URL(page.url()).origin,
			});
		await page.evaluate((url) => navigator.clipboard.writeText(url), pastedUrl);
		await searchInput.press("ControlOrMeta+KeyV");

		await expect(searchInput).toBeFocused();
		await expect(searchInput).toHaveValue(pastedUrl);
		await expect(
			page.getByRole("dialog", { name: "メディアをアップロード" }),
		).toHaveCount(0);
	},
);

test(
	"Workspace source collection supports additive and range selection gestures",
	{
		tag: "@desktop-only",
	},
	async ({ page }) => {
		await page.setViewportSize({ width: 1600, height: 900 });
		await page.goto(sourcePath);
		await waitForAppHydration(page);

		const mediaItems = page.locator("[data-media-id]");
		await expect(mediaItems.nth(4)).toBeVisible();
		const bulkActions = page.getByTestId("bulk-actions-bar");

		await mediaItems.nth(0).click({ modifiers: ["Control"] });
		await expect(bulkActions).toContainText("1件選択中");
		await mediaItems.nth(2).click({ modifiers: ["Control"] });
		await expect(bulkActions).toContainText("2件選択中");
		await mediaItems.nth(4).click({ modifiers: ["Shift"] });
		await expect(bulkActions).toContainText("3件選択中");
	},
);

for (const collection of [
	{ name: "Library", path: searchPath, bulkBar: "search-bulk-actions-bar" },
	{ name: "Source", path: sourcePath, bulkBar: "bulk-actions-bar" },
]) {
	test(`${collection.name} keeps grid tile geometry in bulk selection mode`, async ({
		page,
	}) => {
		await page.route(apiPathPattern("media/getThumbnail"), (route) =>
			route.fulfill({ contentType: "image/webp", body: "" }),
		);
		await page.goto(collection.path);
		await waitForAppHydration(page);
		const tiles = page.locator("[data-media-grid] [data-media-id]");
		const selectMode = page.getByRole("button", {
			name: "複数選択",
			exact: true,
		});
		const bulkBar = page.getByTestId(collection.bulkBar);
		await expect(tiles.nth(1)).toBeVisible();
		await expect(tiles.locator("img")).toHaveCount(0);
		const geometry = () =>
			tiles.evaluateAll((items) => {
				if (items.length < 4) return [];
				const firstTop = items[0].getBoundingClientRect().top;
				return items.slice(0, 4).map((item) => {
					const { x, y, width, height } = item.getBoundingClientRect();
					return { x, rowOffset: y - firstTop, width, height };
				});
			});
		// Hydration can replace the grid between the visibility check and the
		// measurement. Only compare against a fully laid-out first row.
		let original: Awaited<ReturnType<typeof geometry>> = [];
		await expect
			.poll(async () => {
				original = await geometry();
				return original.filter(({ width, height }) => width > 0 && height > 0)
					.length;
			})
			.toBe(4);
		await selectMode.click();
		await expect(tiles.first()).toHaveRole("button");
		await expect(bulkBar).toBeVisible();
		expect(await geometry()).toEqual(original);

		await tiles.first().press("Space");
		await expect(tiles.first()).toHaveAttribute("aria-pressed", "true");
		expect(await geometry()).toEqual(original);
		await selectMode.click();
		await expect(tiles.first()).toHaveRole("link");
		expect(await geometry()).toEqual(original);
	});

	test(`${collection.name} opens media and selects it the same way in grid and list`, async ({
		browserHealth,
		page,
	}) => {
		// Back immediately after opening detail can cancel its initial requests.
		browserHealth.allowRequestFailure(
			apiPathPattern("media/getDetails"),
			"net::ERR_ABORTED",
		);
		browserHealth.allowRequestFailure(
			apiPathPattern("media/getRelated"),
			"net::ERR_ABORTED",
		);
		browserHealth.allowRequestFailure(
			apiPathPattern("jobs/events"),
			"net::ERR_ABORTED",
		);
		const item = page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
		const currentFile = item
			.getByText(E2E_PRIMARY_FILE_NAME, { exact: true })
			.first();
		const grid = page.getByRole("button", {
			name: "グリッド表示",
			exact: true,
		});
		const list = page.getByRole("button", { name: "リスト表示", exact: true });
		const bulkBar = page.getByTestId(collection.bulkBar);

		if (collection.path === searchPath) {
			await openPrimarySearch(page);
		} else {
			await page.goto(collection.path);
			await waitForAppHydration(page);
		}
		await expect(item).toBeVisible();
		// Let the initial sidebar query finish before going Back. Reopening
		// the same item in list mode can reuse the cached projects.
		await Promise.all([
			page.waitForEvent(
				"requestfinished",
				apiRequestMatches("projects/listForMedia"),
			),
			item.click(),
		]);
		await expect(page).toHaveURL(mediaPath(E2E_PRIMARY_MEDIA_ID));
		await expect(
			page.getByRole("heading", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
		).toBeVisible();

		await page.goBack();
		await list.click();
		await currentFile.click();
		await expect(page).toHaveURL(mediaPath(E2E_PRIMARY_MEDIA_ID));
		await expect(
			page.getByRole("heading", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
		).toBeVisible();

		await page.goBack();
		await page.getByRole("button", { name: "複数選択", exact: true }).click();
		await currentFile.click();
		await expect(item).toHaveAttribute("aria-selected", "true");
		await expect(bulkBar).toContainText("1件選択中");
		await grid.click();
		await expect(item).toHaveAttribute("aria-pressed", "true");
		await item.click();
		await expect(bulkBar).toContainText("0件選択中");
	});
}

test(
	"Workspace grid preserves thumbnails when entering and leaving selection mode",
	{ tag: ["@desktop-only", "@dom-stability"] },
	async ({ page }) => {
		await openSearch(page);
		const media = page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
		const thumbnail = media.getByRole("img", { name: E2E_PRIMARY_FILE_NAME });
		await expectDomPreserved({ thumbnail }, async () => {
			await media.press("Space");
			await expect(media).toHaveAttribute("aria-pressed", "true");
			await expect(media).toBeFocused();
		});

		await expectDomPreserved({ thumbnail }, async () => {
			await page.getByRole("button", { name: "複数選択", exact: true }).click();
			await expect(media).toHaveRole("link");
		});
	},
);

test(
	"Workspace global search keeps collection selection independent from preview",
	{
		tag: "@desktop-only",
	},
	async ({ page }) => {
		await page.setViewportSize({ width: 1600, height: 900 });
		await openSearch(page);

		const mediaItems = page.locator("[data-media-id]");
		await expect(mediaItems.nth(1)).toBeVisible();
		const bulkActions = page.getByTestId("search-bulk-actions-bar");

		await mediaItems.nth(0).click({ modifiers: ["Control"] });
		await expect(bulkActions).toContainText("1件選択中");
		await mediaItems.nth(1).click({ modifiers: ["Shift"] });
		await expect(bulkActions).toContainText("2件選択中");
	},
);

test(
	"Workspace fine-pointer collection preserves preview fields and separates selection from opening detail",
	{ tag: ["@desktop-only", "@dom-stability"] },
	async ({ page }) => {
		await page.setViewportSize({ width: 1600, height: 900 });
		await openSearch(page);

		const primaryMedia = page.locator(
			`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`,
		);
		const similarMedia = page.locator(
			`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`,
		);
		const inspector = page.getByRole("complementary", {
			name: "選択中のメディア",
		});
		const heading = inspector.getByRole("heading", { level: 3 });
		await primaryMedia.click();
		await expect(heading).toHaveText(E2E_PRIMARY_FILE_NAME);
		await expectDomPreserved({ heading }, async () => {
			await similarMedia.click();
			await expect(heading).toHaveText(E2E_SIMILAR_FILE_NAME);
			await expect(
				inspector.getByRole("img", { name: E2E_SIMILAR_FILE_NAME }),
			).toBeVisible();
		});
		await expect(page).toHaveURL(/\/search(?:\?.*)?$/);
		await expect(similarMedia).toHaveAttribute("aria-current", "true");
		await expect(similarMedia).not.toHaveAttribute("aria-pressed");

		// Let the detail query settle before navigating back to the collection.
		const relatedLoaded = page.waitForEvent(
			"requestfinished",
			apiRequestMatches("media/getRelated"),
		);
		await similarMedia.dblclick();
		await relatedLoaded;
		await expect(page).toHaveURL(mediaPath(E2E_SIMILAR_MEDIA_ID));
		await expect(
			page.locator(`[data-media-viewer] img[alt="${E2E_SIMILAR_FILE_NAME}"]`),
		).toBeVisible();

		await page.goBack();
		await expect(page).toHaveURL(/\/search(?:\?.*)?$/);
		await expect(primaryMedia).toBeVisible();
		await primaryMedia.focus();
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(mediaPath(E2E_PRIMARY_MEDIA_ID));
	},
);

test("Workspace detail resets zoom and hands focus from More actions to delete confirmation", async ({
	page,
}) => {
	await page.goto(mediaPath(E2E_PRIMARY_MEDIA_ID));
	await waitForAppHydration(page);
	await expect(
		page.getByRole("img", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
	).toBeVisible();

	await page
		.getByRole("button", {
			name: `${E2E_PRIMARY_FILE_NAME}の画像ビューアーを開く`,
			exact: true,
		})
		.click();
	const zoomControls = page.getByRole("toolbar", {
		name: "画像のズーム操作",
	});
	const resetZoom = zoomControls.getByRole("button", {
		name: "画面に合わせる",
	});
	await expect(zoomControls).toBeVisible();
	await expect(resetZoom).toContainText("100%");
	await zoomControls.getByRole("button", { name: "拡大" }).click();
	await expect(resetZoom).toContainText("125%");
	await resetZoom.click();
	await expect(resetZoom).toContainText("100%");

	await page.keyboard.press("Escape");
	const moreActions = page.getByRole("button", {
		name: "その他の操作",
		exact: true,
	});
	await moreActions.scrollIntoViewIfNeeded();
	await moreActions.click();
	await expect(
		page.getByRole("menuitem", { name: "原本をダウンロード", exact: true }),
	).toBeVisible();
	await page
		.getByRole("menuitem", { name: "メディアを削除...", exact: true })
		.click();
	await expect(
		page.getByRole("menuitem", { name: "原本をダウンロード", exact: true }),
	).toBeHidden();
	const deleteDialog = page.getByRole("alertdialog", {
		name: "メディアを削除",
	});
	await expect(deleteDialog).toBeVisible();
	await expect(
		deleteDialog.getByText(/e2e-primary\.pngを削除しますか？/),
	).toBeVisible();
	await expect
		.poll(() =>
			page.evaluate(
				() => document.activeElement?.closest('[role="alertdialog"]') !== null,
			),
		)
		.toBe(true);
	await page.keyboard.press("Escape");
	await expect(deleteDialog).toBeHidden();
});

test("Workspace settings exposes device-local shortcut configuration", async ({
	page,
}) => {
	await page.goto("/config");
	await waitForAppHydration(page);

	await expect(page.locator("form")).toHaveCount(1);
	await selectSettingsCategory(page, "ジョブ");
	await expect(
		page.getByRole("group", { name: "ジョブ処理", exact: true }),
	).toBeVisible();

	await selectSettingsCategory(page, "ショートカット");
	await expect(
		page.getByRole("heading", {
			name: "キーボードショートカット",
			exact: true,
		}),
	).toBeVisible();
	await expect(
		page.getByLabel("コマンドパレット", { exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "すべてリセット", exact: true }),
	).toBeVisible();
});
