import type { Page } from "./browser";
import { waitForAppHydration } from "./test";

export async function selectManagerCategory(page: Page, label: string) {
	await waitForAppHydration(page);
	const navigation = page.getByRole("navigation", { name: "管理カテゴリ" });
	const category = navigation.getByRole("button", {
		name: new RegExp(`^${label}(?: |$)`),
	});
	// The compact navigation only renders categories in the selected group.
	const groups = navigation.getByRole("group", {
		name: "管理カテゴリのグループ",
	});
	if ((await groups.isVisible()) && !(await category.isVisible())) {
		await groups.getByRole("button", { pressed: false }).click();
	}
	await category.click();
}
