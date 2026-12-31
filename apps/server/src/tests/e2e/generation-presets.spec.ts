import { routeApi } from "./support/api";
import {
	mediaPath,
	sourcePath,
	E2E_PRIMARY_MEDIA_ID,
	E2E_PRIMARY_FILE_NAME,
	E2E_SOURCE_ID,
} from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

for (const path of [sourcePath(), "/search"]) {
	test(`generation uses existing tile menus on ${path}`, async ({ page }) => {
		await page.goto(path);
		await waitForAppHydration(page);
		const tile = page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
		await tile.hover();
		await expect(
			page.locator("button").filter({
				hasText:
					/^(画像生成|生成プリセット|この画像を参照して生成|プリセットに登録)$/,
			}),
		).toHaveCount(0);
		const trigger = page.locator(
			`[data-media-action-trigger="${E2E_PRIMARY_MEDIA_ID}"]`,
		);
		await trigger.click();
		const generate = page.getByRole("menuitem", {
			name: "この画像を参照して生成",
		});
		await expect(generate).toHaveCount(0);
		await expect(
			page.getByRole("menuitem", { name: "プリセットに登録" }),
		).toBeVisible();
		await page.keyboard.press("Escape");
		await tile.click({ button: "right" });
		const preset = page.getByRole("menuitem", { name: "プリセットに登録" });
		await preset.click();
		const dialog = page.getByRole("dialog", { name: "プリセットに登録" });
		await expect(dialog.getByLabel("プリセット名")).toHaveValue(
			E2E_PRIMARY_FILE_NAME,
		);
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await page.goBack();
		await page.getByRole("button", { name: "複数選択", exact: true }).click();
		await expect(page.getByText("0件選択中")).toBeVisible();
		await tile.click({ button: "right" });
		await expect(generate).toHaveCount(0);
		await expect(preset).toHaveCount(0);
	});
}
test("registers and edits an outfit from media details", async ({ page }) => {
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await page.getByRole("button", { name: "その他の操作", exact: true }).click();
	await page.getByRole("menuitem", { name: "プリセットに登録" }).click();
	const dialog = page.getByRole("dialog");
	const reference = dialog.getByRole("checkbox", { name: "参照画像" });
	await expect(reference).toBeChecked();
	await reference.click();
	await expect(reference).not.toBeChecked();
	await expect(
		dialog.getByRole("checkbox", { name: "サムネイル" }),
	).toBeChecked();
	await reference.click();
	await dialog.getByLabel("種別").selectOption({ value: "outfit" });
	await dialog.getByLabel("プリセット名").fill("coat-e2e");
	await dialog.getByLabel("正のプロンプト").fill("blue coat");
	await dialog.getByRole("button", { name: "保存", exact: true }).click();
	await expect(page.getByText("coat-e2e", { exact: true })).toBeVisible();
	const menu = page.getByRole("button", { name: "coat-e2e の操作" });
	await menu.click();
	await page.getByRole("menuitem", { name: "編集", exact: true }).click();
	await expect(dialog.getByLabel("正のプロンプト")).toHaveValue("blue coat");
	await expect(dialog.getByLabel("種別")).toHaveValue("outfit");
	await dialog.getByRole("button", { name: "キャンセル" }).click();
	await page.owner.engine.onDialog("accept");
	await menu.click();
	await page.getByRole("menuitem", { name: "削除", exact: true }).click();
	await expect(page.getByText("coat-e2e", { exact: true })).toHaveCount(0);
});

test("manages presets independently under Manager", async ({ page }) => {
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await expect(
		page.getByRole("button", { name: "条件を編集して再生成" }),
	).toHaveCount(0);
	await expect(
		page.getByRole("link", { name: "画像生成", exact: true }),
	).toHaveCount(0);
	await page.goto("/manager");
	await waitForAppHydration(page);
	const tab = page.getByRole("button", { name: /生成プリセット/ });
	await tab.click();
	await page.getByRole("button", { name: /新規作成/ }).click();
	const drawer = page.getByRole("dialog");
	await drawer.getByLabel("プリセット名").fill("style-e2e");
	await drawer.getByLabel("種別").selectOption({ value: "style" });
	await drawer.getByRole("button", { name: "保存", exact: true }).click();
	await page.getByRole("button", { name: "衣装", exact: true }).click();
	await expect(page.getByText("style-e2e", { exact: true })).toHaveCount(0);
	await page.getByRole("button", { name: "画風", exact: true }).click();
	await page
		.getByRole("searchbox", { name: "検索", exact: true })
		.fill("style");
	const menu = page.getByRole("button", { name: "style-e2e の操作" });
	await menu.click();
	await expect(
		page.getByRole("menuitem", { name: "この設定で生成" }),
	).toHaveCount(0);
	await page.owner.engine.onDialog("accept");
	await page.getByRole("menuitem", { name: "削除", exact: true }).click();
	await expect(menu).toHaveCount(0);
});

test("copies the external record and keeps the embedded metadata separate", async ({
	page,
	session: context,
}) => {
	const id = crypto.randomUUID();
	const record = {
		id,
		promptId: "comfy-123",
		snapshot: {
			settings: {
				presets: [],
				references: [],
				positive: "sky",
				negative: "",
				seed: "18446744073709551615",
				useLoras: false,
				useReferences: false,
			},
			revision: "v1",
			model: "test",
			positive: "sky",
			negative: "",
			changes: [],
			references: [],
			loras: [],
		},
		output: {
			artifactId: "out",
			node: "9",
			row: null,
			batch: 0,
			positive: "sky",
			negative: null,
			seed: "18446744073709551615",
		},
	};
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await routeApi(page, "generation/history", (route) =>
		route.fulfill({
			json: {
				...record,
				mediaId: E2E_PRIMARY_MEDIA_ID,
				sourceId: E2E_SOURCE_ID,
			},
		}),
	);
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await page.getByRole("button", { name: "生成情報" }).click();
	await expect(page.getByRole("button", { name: /再生成/ })).toHaveCount(0);
	await page.getByRole("button", { name: "生成条件をコピー" }).click();
	await expect
		.poll(async () => {
			const text = await page.evaluate(() => navigator.clipboard.readText());
			return text.startsWith("{") ? JSON.parse(text) : null;
		})
		.toEqual(record);
});
