import { expect, test, waitForAppHydration } from "./support/test";

test("opens the source dialog without another script request after hydration", async ({
	page,
}) => {
	await page.goto("/search");
	await waitForAppHydration(page);
	const scripts = Promise.withResolvers<void>();
	await page.route("**/*", async (route) => {
		if (route.request().resourceType() === "script") await scripts.promise;
		await route.continue();
	});
	try {
		const add = page
			.locator("aside")
			.getByRole("button", { name: "ソースを追加", exact: true });
		const dialog = page.getByRole("dialog", {
			name: "ソースを追加",
			exact: true,
		});
		await add.click();
		await expect(dialog).toBeVisible({ timeout: 3000 });
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await add.click();
		await expect(dialog).toBeVisible();
	} finally {
		scripts.resolve();
	}
});
