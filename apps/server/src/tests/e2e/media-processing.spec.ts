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
	await expect(section.getByRole("button", { name: "未検証" })).toBeVisible();
	const filtered = page.waitForResponse(endpoint);
	await section.getByRole("button", { name: "未検証" }).click();
	expect((await filtered).ok()).toBe(true);
	await expect(section.getByRole("button", { name: "未検証" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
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
