import { test } from "@e2e-dev/web";
import { expect } from "e2e";
import {
	E2E_SIMILAR_FILE_NAME as file,
	E2E_SIMILAR_MEDIA_ID,
	mediaPath,
} from "../support/fixture";

test("filename search opens the matching image and survives back navigation", async ({
	screen,
}) => {
	await screen.navigate("/search", { waitUntil: "load" });
	await expect(screen.locator("html")).toHaveAttribute("data-hydrated", "true");
	const search = screen.getByRole("combobox", {
		name: "メディアを検索",
		exact: true,
	});
	await search.fill(file);
	await search.press("Enter");
	const token = screen.getByRole("button", {
		name: `name:${file}を解除`,
		exact: true,
	});
	const result = screen.getByRole("link", { name: new RegExp(file) });
	await expect(screen).toHaveURL(/\/search\?search=[0-9a-f-]{36}$/);
	await expect(token).toBeVisible();
	await expect(search).toHaveValue("");
	await expect(result).toBeVisible();
	await result.click();
	await expect(screen).toHaveURL(
		new RegExp(`${mediaPath(E2E_SIMILAR_MEDIA_ID)}/?$`),
	);
	await expect(
		screen.getByRole("heading", { name: file, exact: true }),
	).toBeVisible();
	await expect(
		screen.locator(`img.object-contain[alt="${file}"]`),
	).toBeVisible();
	await screen.back();
	await expect(screen).toHaveURL(/\/search\?search=[0-9a-f-]{36}$/);
	await expect(token).toBeVisible();
	await expect(result).toBeVisible();
});
