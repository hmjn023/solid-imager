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
	await page.getByRole("button", { name: "画像全体", exact: true }).click();
	const dialog = page.getByRole("alertdialog");
	await dialog.getByRole("button", { name: "この画面に留まる" }).click();
	await expect(name).toHaveValue("Mina");
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect(page.getByRole("button", { name: "1 · Mina" })).toBeVisible();
	await page.getByRole("button", { name: "画像全体", exact: true }).click();
	await page.getByRole("button", { name: "領域を検索" }).click();
	await modal.getByRole("button", { name: "領域を検索" }).click();
	await expect(modal.getByRole("link", { name: /Mina/ })).toBeVisible();
	await modal.getByRole("link", { name: /Mina/ }).click();
	await expect(name).toHaveValue("Mina");
	await page.reload();
	await waitForAppHydration(page);
	await expect(name).toHaveValue("Mina");
	await name.fill("Mina draft");
	await page.getByRole("button", { name: "画像全体", exact: true }).click();
	await dialog.getByRole("button", { name: "移動", exact: true }).click();
	await expect(name).toHaveCount(0);
	await page.getByRole("button", { name: "1 · Mina" }).click();
	await expect(name).toHaveValue("Mina");
	expect(requests).toEqual([]);
});

test("keeps committed revisions after a failed batch item", async ({
	page,
	browserHealth,
}) => {
	browserHealth.allowResponseFailure(/changeRegion$/);
	browserHealth.allowConsole(/status of 409 \(Conflict\)/);
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await page
		.getByRole("button", { name: "その他の操作", exact: true })
		.first()
		.click();
	await page
		.getByRole("menuitem", { name: "キャラクターを検出・切り抜き" })
		.click();
	const modal = page.getByRole("dialog");
	for (let i = 0; i < 2; i++) {
		await modal.getByRole("button", { name: "手動で追加" }).click();
		await modal.getByRole("button", { name: "保存", exact: true }).click();
	}
	for (const number of [1, 2])
		await modal
			.getByText(new RegExp("領域 " + number + " "))
			.first()
			.click();
	let requests = 0;
	await page.route("**/ai/regions/changeRegion", (route) =>
		++requests === 2
			? route.fulfill({ status: 409, body: "conflict" })
			: route.continue(),
	);
	await modal.getByRole("button", { name: "選択を除外" }).click();
	await expect(modal.getByRole("alert")).toBeVisible();
	await expect(modal.getByText(/選択中 1 件/)).toBeVisible();
	await modal.getByText("除外を表示").click();
	await modal.getByRole("button", { name: "候補に戻す" }).first().click();
	await expect(modal.getByText(/· 候補/).first()).toBeVisible();
});
