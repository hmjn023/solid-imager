import { regionReviewPageSchema } from "@solid-imager/core/tagging";
import { apiPathPattern, apiRequest, routeApi } from "./support/api";
import {
	E2E_PRIMARY_MEDIA_ID,
	E2E_PRIMARY_FILE_NAME,
	E2E_SOURCE_ID,
} from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

test("save and edit a manual region, restore the list position and reload the saved box", async ({
	page,
}) => {
	await page.goto("/manager");
	await waitForAppHydration(page);
	await page
		.getByRole("navigation", { name: "管理カテゴリ" })
		.getByRole("button", { name: /領域一括レビュー/ })
		.click();
	await expect(page).toHaveURL(/review=true/);
	await page.reload();
	await waitForAppHydration(page);
	await page.getByRole("button", { name: "未検出", exact: true }).click();
	const card = page.locator("section button:has(img)").nth(12);
	await card.click();
	await page.getByRole("button", { name: "手動で追加" }).click();
	const move = page.getByRole("button", {
		name: "矢印キーまたはドラッグで移動",
	});
	await expect(
		page.getByRole("button", { name: /矢印キーまたはドラッグで.*を調整/ }),
	).toHaveCount(8);
	await expect(
		page.getByRole("button", { name: "保存", exact: true }),
	).toBeEnabled();
	const bounds = async () => {
		const box = await move.boundingBox();
		if (!box) throw new Error("Missing move target");
		return box;
	};
	const drag = async (x: number, y: number, dx: number, dy: number) => {
		await page.mouse.move(x, y);
		await page.mouse.down();
		for (let step = 1; step <= 4; step++)
			await page.mouse.move(x + (dx * step) / 4, y + (dy * step) / 4);
		await page.mouse.up();
	};
	await page.evaluate(() =>
		document.addEventListener("dragstart", () => {
			document.body.dataset.dragged = "yes";
		}),
	);
	const start = await bounds();
	await drag(start.x + start.width * 0.7, start.y + start.height * 0.6, 12, 8);
	const moved = await bounds();
	expect(moved.x - start.x).toBeCloseTo(12, 0);
	expect(moved.y - start.y).toBeCloseTo(8, 0);
	await drag(moved.x, moved.y, 15, 10);
	const resized = await bounds();
	expect(resized.width).toBeCloseTo(moved.width - 15, 0);
	expect(resized.height).toBeCloseTo(moved.height - 10, 0);
	await drag(resized.x + resized.width, resized.y + resized.height / 2, -10, 0);
	expect((await bounds()).width).toBeCloseTo(resized.width - 10, 0);
	await drag(start.x - 8, start.y + 25, 30, 0);
	expect(
		await page.evaluate(() => document.body.dataset.dragged),
	).toBeUndefined();
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect(move).toHaveCount(0, { timeout: 5000 });
	await expect(page.getByText("領域を保存しました")).toBeVisible();
	await page.getByRole("button", { name: "次の画像", exact: true }).click();
	await expect(page.getByText(/^14 \/ \d+ 枚目$/)).toBeVisible();
	await page.getByRole("button", { name: "前の画像", exact: true }).click();
	await expect(page.getByText(/^13 \/ \d+ 枚目$/)).toBeVisible();
	await page.getByRole("button", { name: "一覧に戻る" }).click();
	await expect(
		page.getByRole("button", { name: "未検出", exact: true }),
	).toHaveAttribute("aria-pressed", "true");
	await expect(card.locator(".region-box")).toHaveCount(1);
	await expect(card).toBeInViewport();
	await expect(card).toBeFocused();
	const original = await card.locator(".region-box").getAttribute("style");
	await card.click();
	await page.getByRole("button", { name: "編集", exact: true }).first().click();
	const current = await bounds();
	await drag(
		current.x + current.width / 2,
		current.y + current.height / 2,
		-25,
		0,
	);
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect(move).toHaveCount(0);
	await page.getByRole("button", { name: "一覧に戻る" }).click();
	await expect(card.locator(".region-box")).toBeVisible();
	const edited = await card.locator(".region-box").getAttribute("style");
	expect(edited).not.toEqual(original);
	await page.reload();
	await waitForAppHydration(page);
	await page.getByRole("button", { name: "未検出", exact: true }).click();
	await expect(card.locator(".region-box")).toHaveAttribute(
		"style",
		edited ?? "",
	);
	await card.click();
	await expect(
		page.getByRole("button", { name: "編集", exact: true }).first(),
	).toBeVisible();
});

test("detect and review a page including an image without candidates", async ({
	page,
}) => {
	const item = {
		mediaId: E2E_PRIMARY_MEDIA_ID,
		sourceId: E2E_SOURCE_ID,
		fileName: E2E_PRIMARY_FILE_NAME,
		sourceRevision: "v1",
		boxes: [],
	};
	let started = false;
	let detected = false;
	const jobId = crypto.randomUUID();
	await routeApi(page, "jobs/activeBatches", (route) => {
		if (started) detected = true;
		return route.fulfill({ json: [] });
	});
	let reviewed = false;
	await routeApi(page, "ai/listRegionReviews", (route) => {
		const { status } = route.request().postDataJSON();
		const show =
			status === (reviewed ? "reviewed" : detected ? "ready" : "pending");
		return route.fulfill({
			json: {
				items: show
					? [{ ...item, sourceRevision: detected ? "v1" : null }]
					: [],
				hasMore: false,
				page: 1,
				pageSize: 24,
				counts: {
					pending: detected ? 0 : 1,
					ready: detected && !reviewed ? 1 : 0,
					reviewed: reviewed ? 1 : 0,
				},
			},
		});
	});
	await routeApi(page, "ai/startRegionDetection", (route) => {
		started = true;
		return route.fulfill({ json: { jobId, total: 1 } });
	});
	await routeApi(page, "ai/approveRegions", (route) => {
		expect(route.request().postDataJSON()).toEqual({
			mediaId: item.mediaId,
			sourceRevision: "v1",
			candidates: [],
		});
		reviewed = true;
		return route.fulfill({ json: true });
	});
	await page.goto("/manager?review=true");
	await waitForAppHydration(page);
	await page.getByRole("button", { name: /未検出の\d+枚を一括検出/ }).click();
	await expect(page.getByText("0 領域", { exact: true })).toBeVisible();
	await page.getByText("表示分をすべて選択").click();
	await page.locator("section button:has(img)").first().click();
	await page.getByRole("button", { name: "一覧に戻る" }).click();
	await page.getByRole("button", { name: "確認済みにする" }).click();
	await expect(
		page.getByText("このページに対象の画像はありません"),
	).toBeVisible();
	await page.getByRole("button", { name: "確認済み", exact: true }).click();
	await expect(page.getByText("0 領域", { exact: true })).toBeVisible();
});

test("running detection leaves an entire pending card reachable on short screens", async ({
	page,
}) => {
	const jobId = crypto.randomUUID();
	let started = false;
	await routeApi(page, "jobs/activeBatches", (route) =>
		route.fulfill({
			json: started ? [{ id: jobId, type: "region_detection_parent" }] : [],
		}),
	);
	await routeApi(page, "ai/startRegionDetection", (route) => {
		started = true;
		return route.fulfill({ json: { jobId, total: 600 } });
	});
	await page.setViewportSize({ width: 320, height: 568 });
	await page.goto("/manager?review=true&reviewStatus=pending");
	await waitForAppHydration(page);
	const card = page.locator("[data-review-card]").first();
	await expect(card).toBeVisible();
	await page.getByRole("button", { name: /未検出の\d+枚を一括検出/ }).click();
	await expect(
		page.getByRole("button", { name: "ジョブで進捗を確認" }),
	).toBeVisible();
	// Starting detection refreshes the list after the progress link appears.
	await expect(card.getByRole("button")).toBeEnabled();
	await card.scrollIntoViewIfNeeded();
	await expect(card).toBeInViewport({ ratio: 1 });
	await card.getByRole("button").click();
	await expect(page.getByRole("button", { name: "手動で追加" })).toBeVisible();
});

test("open region review from compact manager tools", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/manager");
	await waitForAppHydration(page);
	const navigation = page.getByRole("navigation", { name: "管理カテゴリ" });
	const tools = navigation.getByRole("button", { name: /ツール/ });
	await tools.click();
	const open = page.getByRole("button", {
		name: "領域一括レビューを開く",
		exact: true,
	});
	await expect(open).toBeVisible();
	await navigation.getByRole("button", { name: "領域一括レビュー" }).click();
	await expect(page).toHaveURL(/review=true/);
	await page.getByRole("button", { name: "管理のツールに戻る" }).click();
	await expect(tools).toHaveAttribute("aria-pressed", "true");
	await expect(open).toBeVisible();
	await open.click();
	await expect(page).toHaveURL(/review=true/);
	await page.goBack();
	await expect(open).toBeVisible();
});

test("navigate across pages, reload a bookmark, and return to the list with browser history", async ({
	page,
}) => {
	await page.goto("/manager?review=true&reviewStatus=pending");
	await waitForAppHydration(page);
	const cards = page.locator("section button:has(img)");
	await expect(cards).toHaveCount(24);
	await cards.last().click();
	await expect(page.getByText(/^24 \/ \d+ 枚目$/)).toBeVisible();
	const next = page.getByRole("button", { name: "次の画像", exact: true });
	await expect(next).toBeEnabled();
	await page.keyboard.press("ArrowRight");
	await expect(page.getByText(/^25 \/ \d+ 枚目$/)).toBeVisible();
	await expect(page).toHaveURL(/reviewPage=2/);
	const name = await page.locator("section h1").first().innerText();
	await page.reload();
	await waitForAppHydration(page);
	await expect(page.locator("section h1").first()).toHaveText(name);
	await expect(page.getByRole("button", { name: "前の画像" })).toBeEnabled();
	await page.keyboard.press("ArrowLeft");
	await expect(page.getByText(/^24 \/ \d+ 枚目$/)).toBeVisible();
	await page.goBack();
	await expect(cards).toHaveCount(24);
	await expect(
		page.getByRole("button", { name: "未検出", exact: true }),
	).toHaveAttribute("aria-pressed", "true");
	await page.getByRole("button", { name: "次へ", exact: true }).click();
	await expect(page).toHaveURL(/reviewPage=2/);
	await page.reload();
	await waitForAppHydration(page);
	await expect(cards.first().locator("img")).toHaveAttribute("alt", name);
	await page.setViewportSize({ width: 390, height: 844 });
	await cards.first().click();
	await expect(page.locator("section h1").first()).toHaveText(name);
	await expect(page.getByRole("button", { name: "手動で追加" })).toBeEnabled();
	await page.keyboard.press("Escape");
	await expect(cards.first()).toBeVisible();
});

test("skip and finish zero-candidate images, then recover from an empty last page", async ({
	page,
}) => {
	const pending = async (number: number) => {
		const response = await apiRequest(page.request, "ai/listRegionReviews", {
			status: "pending",
			page: number,
		});
		return regionReviewPageSchema.assert(await response.json()).items;
	};
	const items = [...(await pending(1)), ...(await pending(2))]
		.slice(0, 26)
		.map((item) => ({ ...item, sourceRevision: "v1", boxes: [] }));
	let ready = items.slice();
	await routeApi(page, "ai/listRegionReviews", (route) => {
		const pageNumber = Math.min(
			route.request().postDataJSON().page,
			Math.ceil(ready.length / 24),
		);
		return route.fulfill({
			json: {
				items: ready.slice((pageNumber - 1) * 24, pageNumber * 24),
				hasMore: pageNumber * 24 < ready.length,
				page: pageNumber,
				pageSize: 24,
				counts: {
					ready: ready.length,
					reviewed: items.length - ready.length,
					pending: 0,
				},
			},
		});
	});
	await routeApi(page, "ai/approveRegions", (route) => {
		const { mediaId, candidates } = route.request().postDataJSON();
		expect(candidates).toEqual([]);
		ready = ready.filter((item) => item.mediaId !== mediaId);
		return route.fulfill({ json: true });
	});
	await page.goto("/manager?review=true");
	await waitForAppHydration(page);
	const cards = page.locator("section button:has(img)");
	await cards.nth(22).click();
	await page.getByRole("button", { name: "スキップ", exact: true }).click();
	await expect(
		page.getByRole("heading", { name: items[23].fileName }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "確認完了して次へ" }),
	).toBeEnabled();
	await page.keyboard.press("Shift+Enter");
	await expect(
		page.getByRole("heading", { name: items[24].fileName }),
	).toBeVisible();
	await expect(
		page.getByText("確認済み 1 / 26 枚 ・ 残り 25 枚"),
	).toBeVisible();
	await page.getByRole("button", { name: "スキップ", exact: true }).click();
	await expect(
		page.getByRole("button", { name: "確認完了して一覧へ" }),
	).toBeEnabled();
	await page.keyboard.press("Shift+Enter");
	await expect(cards).toHaveCount(24);
	await expect(
		page.getByText("確認済み 2 / 26 枚 ・ 残り 24 枚"),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "前へ", exact: true }),
	).toBeDisabled();
	await expect(page).toHaveURL(/reviewPage=1/);
});

test("saving regions keeps only explicit image selections across navigation and approval", async ({
	page,
}) => {
	const response = await apiRequest(page.request, "ai/listRegionReviews", {
		status: "ready",
	});
	const [first, second] = regionReviewPageSchema.assert(
		await response.json(),
	).items;
	await page.goto("/manager?review=true");
	await waitForAppHydration(page);
	const selected = page.getByRole("checkbox", { name: first.fileName });
	const saved = page.getByRole("checkbox", { name: second.fileName });
	const open = page.getByRole("button", { name: second.fileName });
	await selected.click();
	await open.click();
	await page.getByRole("button", { name: "一覧に戻る" }).click();
	await expect(saved).not.toBeChecked();
	await open.click();
	await page
		.getByRole("region", { name: "領域とプレビュー" })
		.getByRole("checkbox", { name: /候補/ })
		.first()
		.click();
	const finishAll = page.getByRole("button", { name: "全2件を登録して一覧へ" });
	await expect(finishAll).toBeDisabled();
	let approvals = 0;
	await page.route(apiPathPattern("ai/approveRegions"), async (route) => {
		approvals++;
		await route.continue();
	});
	await page.getByRole("heading", { name: second.fileName }).click();
	await page.keyboard.press("Shift+Enter");
	await page.getByRole("button", { name: "選択した1件を保存" }).click();
	await expect(
		page.getByText("領域を更新しました", { exact: true }),
	).toBeVisible();
	await page.getByRole("button", { name: "一覧に戻る" }).click();
	await expect(saved).not.toBeChecked();
	await expect(selected).toBeChecked();
	await expect(page.getByText("1枚選択中・未登録の候補 2件")).toBeVisible();
	expect(approvals).toBe(0);
	const refreshed = await apiRequest(page.request, "ai/listRegionReviews", {
		status: "ready",
	});
	const item = regionReviewPageSchema
		.assert(await refreshed.json())
		.items.find((row) => row.mediaId === second.mediaId);
	expect(item?.boxes.map((box) => box.state).sort()).toEqual([
		"candidate",
		"registered",
	]);
	await page
		.getByRole("button", { name: "管理のツールに戻る", exact: true })
		.click();
	await page
		.getByRole("navigation", { name: "管理カテゴリ" })
		.getByRole("button", { name: /領域一括レビュー/ })
		.click();
	await expect(saved).not.toBeChecked();
	await expect(selected).toBeChecked();
	await page.reload();
	await waitForAppHydration(page);
	await expect(saved).not.toBeChecked();
	await expect(selected).toBeChecked();
	await page.getByRole("button", { name: "未検出", exact: true }).click();
	await page.getByRole("button", { name: "確認待ち", exact: true }).click();
	await expect(saved).not.toBeChecked();
	await saved.click();
	await expect(saved).toBeChecked();
	await saved.click();
	await expect(saved).not.toBeChecked();
	await page.reload();
	await waitForAppHydration(page);
	await expect(saved).not.toBeChecked();
	await expect(selected).toBeChecked();
	await page.getByRole("button", { name: "登録して確認完了" }).click();
	await expect(selected).toHaveCount(0);
	await expect(saved).not.toBeChecked();
	const after = await apiRequest(page.request, "ai/listRegionReviews", {
		status: "ready",
	});
	const ready = regionReviewPageSchema.assert(await after.json()).items;
	expect(ready.map((row) => row.mediaId)).toEqual([second.mediaId]);
	expect(ready[0].boxes.map((box) => box.state).sort()).toEqual([
		"candidate",
		"registered",
	]);
});
