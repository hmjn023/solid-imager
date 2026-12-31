import { test } from "@e2e-dev/web";
import { expect } from "e2e";
import { mediaPath } from "../support/fixture";

test("assigns a tag, reloads the image and removes the assignment", async ({
	screen,
}) => {
	await screen.navigate(mediaPath(), { waitUntil: "load" });
	const html = screen.locator("html");
	await expect(html).toHaveAttribute("data-hydrated", "true");
	const tags = screen.locator("xpath=../..", {
		within: screen.getByRole("heading", { name: "タグ", exact: true }),
	});
	const edit = tags.getByRole("button", { name: "編集", exact: true });
	const dialog = screen.getByRole("dialog", {
		name: "タグを割り当てる",
		exact: true,
	});
	const input = dialog.getByRole("combobox", { name: "タグ名", exact: true });
	const remove = dialog.getByRole("button", {
		name: "「night sky」の割り当てを外す",
		exact: true,
	});
	const save = dialog.getByRole("button", { name: "保存", exact: true });
	const badge = tags.getByText("night sky", { exact: true });
	await edit.click();
	await input.fill("night sky");
	await input.press("Enter");
	await expect(remove).toBeVisible();
	await save.click();
	await expect(dialog).toBeHidden();
	await expect(badge).toBeVisible();
	await screen.reload();
	await expect(html).toHaveAttribute("data-hydrated", "true");
	await expect(badge).toBeVisible();
	await edit.click();
	await remove.click();
	await save.click();
	await expect(dialog).toBeHidden();
	await expect(badge).toBeHidden();
	await screen.reload();
	await expect(html).toHaveAttribute("data-hydrated", "true");
	await expect(edit).toBeVisible();
	await expect(badge).toBeHidden();
});
