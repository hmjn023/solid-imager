import { test } from "@e2e-dev/web";
import { expect } from "e2e";

test.describe("Gallery dialog", () => {
	test.beforeEach(async ({ screen }) => {
		await screen.navigate("/", { waitUntil: "load" });
		await screen.getByRole("button", "Open dialog").tap();
		await expect(screen.getByRole("dialog", "Example dialog")).toBeVisible();
	});

	test("selects the list layout with the keyboard", async ({ screen }) => {
		const layout = screen
			.getByRole("dialog", "Example dialog")
			.getByRole("group", "Layout");
		const grid = layout.getByRole("button", "Grid");
		const list = layout.getByRole("button", "List");
		await expect(grid).toHaveAttribute("aria-pressed", "true");
		await grid.focus();
		await screen.keyboard.press("ArrowRight");
		await expect(list).toBeFocused();
		await screen.keyboard.press("Space");

		await expect(list).toHaveAttribute("aria-pressed", "true");
		await expect(grid).toHaveAttribute("aria-pressed", "false");
	});

	test("Escape closes the dialog and restores focus to the trigger", async ({
		screen,
	}) => {
		await screen.keyboard.press("Escape");

		await expect(screen.getByRole("dialog", "Example dialog")).toBeHidden();
		await expect(screen.getByRole("button", "Open dialog")).toBeFocused();
	});
});
