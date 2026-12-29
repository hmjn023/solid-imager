import { routeApi } from "./support/api";
import {
	E2E_PRIMARY_MEDIA_ID,
	E2E_PRIMARY_FILE_NAME,
	E2E_SOURCE_ID,
} from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

test("open a pending image in the region review editor", async ({ page }) => {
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
	await page.locator("section button:has(img)").first().click();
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
		await page.mouse.move(x + dx, y + dy, { steps: 4 });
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
	await page.getByRole("button", { name: "キャンセル", exact: true }).click();
	await page.getByRole("button", { name: "領域一括レビュー" }).click();
	await expect(
		page.getByRole("button", { name: "未検出", exact: true }),
	).toHaveAttribute("aria-pressed", "true");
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
	let detected = false;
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
			},
		});
	});
	await routeApi(page, "ai/startRegionDetection", (route) => {
		detected = true;
		return route.fulfill({ json: { jobId: crypto.randomUUID(), total: 1 } });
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
	await page.getByRole("button", { name: "全画像の未検出分を処理" }).click();
	await expect(page.getByText("0 領域", { exact: true })).toBeVisible();
	await page.getByText("表示分をすべて選択").click();
	await page
		.getByRole("button", { name: "1 枚の候補を登録して確認済みにする" })
		.click();
	await expect(
		page.getByText("このページに対象の画像はありません"),
	).toBeVisible();
	await page.getByRole("button", { name: "確認済み", exact: true }).click();
	await expect(page.getByText("0 領域", { exact: true })).toBeVisible();
});

test("open region review from compact manager tools", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/manager");
	await waitForAppHydration(page);
	const navigation = page.getByRole("navigation", { name: "管理カテゴリ" });
	await navigation.getByRole("button", { name: /ツール/ }).click();
	await navigation.getByRole("button", { name: "領域一括レビュー" }).click();
	await expect(page).toHaveURL(/review=true/);
});
