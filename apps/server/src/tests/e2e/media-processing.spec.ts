import { apiPathPattern, routeApi } from "./support/api";
import { expect, test, waitForAppHydration } from "./support/test";

test("loads persisted media states on demand and filters without job events", async ({
	page,
}) => {
	await page.goto("/jobs");
	await waitForAppHydration(page);
	const panel = page.getByRole("button", { name: "メディアの処理状況" });
	const endpoint = apiPathPattern("jobs/processing");
	const load = page.waitForResponse(endpoint);
	await panel.click();
	expect((await load).ok()).toBe(true);
	const section = panel.locator("..");
	await expect(
		section.getByRole("button", { name: "未検証", exact: true }),
	).toBeVisible();
	const filtered = page.waitForResponse(endpoint);
	await section.getByRole("button", { name: "未検証", exact: true }).click();
	expect((await filtered).ok()).toBe(true);
	await expect(
		section.getByRole("button", { name: "未検証", exact: true }),
	).toHaveAttribute("aria-pressed", "true");
	await panel.click();
	await expect(panel).toHaveAttribute("aria-expanded", "false");
});

test("clears the retry error after refreshing persisted media states", async ({
	page,
}) => {
	await routeApi(page, "jobs/processing", (route) =>
		route.fulfill({
			json: {
				items: [
					{
						mediaId: crypto.randomUUID(),
						fileName: "fixture.png",
						kind: "thumbnail",
						revision: "a".repeat(64),
						ticketId: null,
						status: "failed",
						attemptCount: 1,
						updatedAt: new Date().toISOString(),
						availableAt: null,
						failure: "processing",
					},
				],
				hasMore: false,
			},
		}),
	);
	await routeApi(page, "jobs/retryProcessing", (route) =>
		route.fulfill({ json: false }),
	);
	await page.goto("/jobs");
	await waitForAppHydration(page);
	const panel = page.getByRole("button", { name: "メディアの処理状況" });
	await panel.click();
	const section = panel.locator("..");
	await section.getByRole("button", { name: "再試行" }).click();
	await expect(section.getByRole("alert")).toBeVisible();
	await section.getByRole("button", { name: "更新", exact: true }).click();
	await expect(section.getByRole("alert")).toHaveCount(0);
});

test("region processing retry identifies the region and model", async ({
	page,
}) => {
	const regionId = crypto.randomUUID(),
		mediaId = crypto.randomUUID();
	const revision = "a".repeat(64);
	await routeApi(page, "jobs/processing", (route) =>
		route.fulfill({
			json: {
				items:
					new URL(route.request().url()).searchParams.get("regions") === "true"
						? [
								{
									regionId,
									mediaId,
									kind: "ccip",
									revision,
									fileName: "region.png",
									ticketId: null,
									status: "failed",
									attemptCount: 2,
									updatedAt: new Date().toISOString(),
									availableAt: null,
									failure: "expired",
								},
							]
						: [],
				hasMore: false,
			},
		}),
	);
	await routeApi(page, "jobs/retryProcessing", (route) =>
		route.fulfill({ json: true }),
	);
	await page.goto("/jobs");
	await waitForAppHydration(page);
	await page.getByRole("button", { name: "メディアの処理状況" }).click();
	await page.getByRole("button", { name: "領域の処理を表示" }).click();
	await expect(page.getByText(regionId)).toBeVisible();
	const retry = page.waitForRequest(apiPathPattern("jobs/retryProcessing"));
	await page.getByRole("button", { name: "再試行", exact: true }).click();
	expect((await retry).postDataJSON()).toEqual({
		mediaId,
		regionId,
		kind: "ccip",
		revision,
	});
});

test("opens the matching scope and filter from collapsed processing counts", async ({
	page,
}) => {
	await routeApi(page, "jobs/processingSummary", (route) =>
		route.fulfill({
			json: {
				media: { failed: 0, unverified: 31 },
				regions: { failed: 2, unverified: 0 },
			},
		}),
	);
	// Enter through client navigation so the summary fixture also applies to the first request.
	await page.goto("/about");
	await waitForAppHydration(page);
	const menu = page.getByRole("button", {
		name: "メニューを開く",
		exact: true,
	});
	if (await menu.isVisible()) await menu.click();
	await page.getByRole("link", { name: /^ジョブ(?:（|$)/ }).click();
	const panel = page.getByRole("button", { name: "メディアの処理状況" });
	await expect(panel).toHaveAttribute("aria-expanded", "false");
	await expect(
		page.getByRole("button", { name: "メディア · 未検証 31" }),
	).toBeVisible();
	const request = page.waitForRequest(apiPathPattern("jobs/processing"));
	await page.getByRole("button", { name: "領域 · 失敗 2" }).click();
	const params = new URL((await request).url()).searchParams;
	expect(params.get("regions")).toBe("true");
	expect(params.get("status")).toBe("failed");
	await expect(panel).toHaveAttribute("aria-expanded", "true");
});
