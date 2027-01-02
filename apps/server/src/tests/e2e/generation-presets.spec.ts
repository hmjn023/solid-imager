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
	const editor = page.getByRole("dialog");
	await editor.getByLabel("プリセット名").fill("style-e2e");
	await editor.getByLabel("正のプロンプト").fill("watercolor sky");
	await editor.getByLabel("負のプロンプト").fill("watermark");
	const picker = editor.getByRole("searchbox", { name: "キャラクター" });
	await picker.fill("Mira");
	const candidateBox = await picker.boundingBox();
	const promptBox = await editor.getByLabel("正のプロンプト").boundingBox();
	expect(
		candidateBox &&
			promptBox &&
			candidateBox.x + candidateBox.width <= promptBox.x,
	).toBe(true);
	await editor.getByLabel("対応モデル").fill("Aurora");
	await editor.getByLabel("種別").selectOption({ value: "style" });
	await editor.getByRole("button", { name: "保存", exact: true }).click();
	await page.getByRole("button", { name: "衣装", exact: true }).click();
	await expect(page.getByText("style-e2e", { exact: true })).toHaveCount(0);
	await page.getByRole("button", { name: "絞り込みを解除" }).click();
	const row = page.getByRole("button", { name: "style-e2e", exact: true });
	await expect(row).toBeVisible();
	const search = page.getByRole("searchbox", { name: "検索", exact: true });
	await search.fill("watercolor desert");
	await expect(row).toHaveCount(0);
	await search.fill("SKY aurora");
	const grid = page.getByRole("button", { name: "グリッド表示", exact: true });
	const list = page.getByRole("button", { name: "リスト表示", exact: true });
	await expect(grid).toHaveAttribute("aria-pressed", "true");
	await list.click();
	await expect(list).toHaveAttribute("aria-pressed", "true");
	await expect(search).toHaveValue("SKY aurora");
	await expect(row.getByText("watercolor sky", { exact: true })).toBeVisible();
	await grid.click();
	await expect(row.getByText("watercolor sky", { exact: true })).toBeHidden();
	await expect(search).toHaveValue("SKY aurora");
	await row.click();
	await expect(editor.getByLabel("種別")).toHaveValue("style");
	await expect(editor.getByLabel("負のプロンプト")).toHaveValue("watermark");
	const prompt = editor.getByLabel("正のプロンプト");
	await prompt.fill("unsaved");
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "編集を続ける" }).click();
	await expect(prompt).toHaveValue("unsaved");
	await editor.getByRole("button", { name: "キャンセル" }).click();
	await page.getByRole("button", { name: "破棄", exact: true }).click();
	await expect(row).toBeVisible();
	await row.click();
	await expect(prompt).toHaveValue("watercolor sky");
	await prompt.fill("temporary");
	await prompt.fill("watercolor sky");
	await page.keyboard.press("Escape");
	await expect(editor).toBeHidden();
	await list.click();
	await page.goto("/manager");
	await waitForAppHydration(page);
	await tab.click();
	await expect(list).toHaveAttribute("aria-pressed", "true");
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
