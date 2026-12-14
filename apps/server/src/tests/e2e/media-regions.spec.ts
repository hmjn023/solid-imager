import { mediaPath } from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

test("manual region persists without running detection and can be rendered", async ({
	page,
}) => {
	const requests: string[] = [];
	page.on("request", (req) => {
		if (req.url().includes("/character-crops")) requests.push(req.url());
	});
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	const open = async () => {
		await page
			.getByRole("button", { name: "その他の操作", exact: true })
			.first()
			.click();
		await page
			.getByRole("menuitem", { name: "キャラクターを検出・切り抜き" })
			.click();
	};
	await open();
	const modal = page.getByRole("dialog");
	await modal.getByRole("button", { name: "手動で追加" }).click();
	await modal.getByRole("button", { name: "保存", exact: true }).click();
	await expect(modal.getByText(/登録済み/).first()).toBeVisible();
	await page.keyboard.press("Escape");
	await page.reload();
	await waitForAppHydration(page);
	await open();
	await modal.getByRole("button", { name: "プレビュー" }).first().click();
	await expect(
		modal.getByRole("link", { name: "切り抜きをダウンロード" }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await page.setViewportSize({ width: 390, height: 844 });
	await page
		.getByRole("button", { name: /1 · 登録済み/ })
		.first()
		.click();
	const name = page.getByRole("textbox", { name: "名前", exact: true });
	await name.fill("Mina");
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect(page.getByRole("button", { name: "1 · Mina" })).toBeVisible();
	await page.getByRole("button", { name: "画像全体", exact: true }).click();
	await page.getByRole("button", { name: "領域を検索" }).click();
	await modal.getByRole("button", { name: "領域を検索" }).click();
	await expect(modal.getByRole("link", { name: /Mina/ })).toBeVisible();
	await modal.getByRole("link", { name: /Mina/ }).click();
	await expect(name).toHaveValue("Mina");
	expect(requests).toEqual([]);
});
