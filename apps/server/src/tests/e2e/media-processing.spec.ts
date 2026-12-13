import { apiPathPattern } from "./support/api";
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
