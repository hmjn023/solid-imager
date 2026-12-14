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

test("a delayed job refreshes both the open modal and the inspector without another detection", async ({
	page,
	request,
}) => {
	const { apiRequest, routeApi } = await import("./support/api");
	const { E2E_PRIMARY_MEDIA_ID: mediaId } = await import("./support/fixture");
	const { regionSchema } = await import("@solid-imager/core/tagging");
	const add = await apiRequest(request, "ai/changeRegion", {
		mediaId,
		action: "add",
		reason: "job-refresh",
		box: { x: 0, y: 0, width: 1, height: 1 },
	});
	const row = regionSchema
		.array()
		.parse(await add.json())
		.find((item) => item.manualReason === "job-refresh");
	if (!row) throw new Error("Missing job fixture");
	const rename = async (revision: number, label: string) => {
		const response = await apiRequest(request, "ai/changeRegion", {
			mediaId,
			id: row.id,
			revision,
			action: "metadata",
			metadata: { label, description: "", favorite: false, rating: 0 },
		});
		expect(response.ok()).toBe(true);
	};
	await rename(row.revision, "Before job");
	const id = crypto.randomUUID();
	await routeApi(page, "ai/queueRegionTags", (route) =>
		route.fulfill({ json: { jobIds: [id] } }),
	);
	await routeApi(page, "jobs/get", (route) =>
		route.fulfill({
			json: {
				id,
				type: "region_tagging",
				status: "completed",
				mediaSourceId: null,
				parentId: null,
				error: null,
				progress: null,
				artifact: null,
				createdAt: new Date(),
				updatedAt: new Date(),
				startedAt: null,
				finishedAt: null,
				cancelRequestedAt: null,
				cancelledAt: null,
				attemptCount: 1,
				targetMediaId: null,
				targetMediaModifiedAt: null,
			},
		}),
	);
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await page.getByRole("button", { name: "人物領域を管理" }).click();
	const modal = page.getByRole("dialog");
	await modal.getByText(/Before job/).click();
	await modal
		.getByRole("button", { name: "登録済みの選択にAIタグ付け" })
		.click();
	await expect(modal.getByText(/件の領域をジョブに登録しました/)).toBeVisible();
	await rename(row.revision + 1, "After job");
	await expect(modal.getByText(/After job/)).toBeVisible({ timeout: 12000 });
	await modal
		.getByText(/After job/)
		.locator("../..")
		.getByRole("button", { name: "プレビュー" })
		.click();
	await expect(
		modal.getByRole("link", { name: "切り抜きをダウンロード" }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("button", { name: /After job/ })).toBeVisible();
});
