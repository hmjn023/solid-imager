import { mediaPath } from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

test("registers and edits an outfit from media details", async ({ page }) => {
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await page.getByRole("button", { name: "生成プリセット" }).click();
	const dialog = page.getByRole("dialog", { name: "生成プリセット" });
	await dialog
		.getByRole("button", { name: "この画像を衣装として登録" })
		.click();
	await dialog.getByLabel("プリセット名").fill("coat-e2e");
	await dialog.getByLabel("正のプロンプト").fill("blue coat");
	await dialog.getByRole("button", { name: "保存", exact: true }).click();
	await expect(dialog.getByText("coat-e2e", { exact: true })).toBeVisible();
	await dialog.getByRole("button", { name: "編集", exact: true }).click();
	await expect(dialog.getByLabel("正のプロンプト")).toHaveValue("blue coat");
	await expect(dialog.getByLabel("種別")).toHaveValue("outfit");
	await dialog.getByRole("button", { name: "キャンセル" }).click();
	page.once("dialog", (d) => d.accept());
	await dialog.getByRole("button", { name: "削除", exact: true }).click();
	await expect(dialog.getByText("coat-e2e", { exact: true })).toHaveCount(0);
});
