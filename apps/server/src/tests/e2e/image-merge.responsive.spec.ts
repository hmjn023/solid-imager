import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { mediaSearchResponseSchema } from "@solid-imager/core/media";
import { redPsd } from "../fixtures/red-psd";
import { apiRequest } from "./support/api";
import {
	E2E_PRIMARY_MEDIA_ID,
	E2E_SIMILAR_MEDIA_ID,
	E2E_SOURCE_ID,
	E2E_SOURCE_NAME,
	getE2eRuntimeDir,
	sourcePath,
} from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

for (const route of ["/search", sourcePath()]) {
	test(`merge images into another source from ${route}`, async ({ page }) => {
		const id = randomUUID();
		const directory = path.join(getE2eRuntimeDir(), id);
		const name = `Merge destination ${id}`;
		await mkdir(directory);
		const created = await apiRequest(page.request, "sources/create", {
			id,
			name,
			description: null,
			type: "local",
			connectionInfo: { path: directory },
		});
		expect(created.ok()).toBe(true);
		try {
			await page.goto(route);
			await waitForAppHydration(page);
			const button = (name: string) =>
				page.getByRole("button", { name, exact: true });
			await button("複数選択").click();
			await page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`).click();
			await expect(button("画像を結合")).toHaveCount(0);
			await page.locator(`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`).click();
			await button("画像を結合").click();
			const dialog = page.getByRole("dialog", { name: "画像を結合" });
			const field = dialog.getByRole("combobox", { name: /^保存先ソース/ });
			await expect(field).toContainText(E2E_SOURCE_NAME);
			await field.click();
			await dialog.getByRole("option", { name, exact: true }).click();
			await button("縦").click();
			await expect(field).toContainText(name);
			await button("結合して保存").click();
			await button("画像を開く").click();
			const result = await apiRequest(page.request, "media/search", {
				sourceId: id,
				params: { limit: 2, offset: 0 },
			});
			const { media } = mediaSearchResponseSchema.assert(await result.json());
			expect(media.length).toBe(1);
			expect(media[0].height).toBe(512);
			await expect(page).toHaveURL(
				(url) => url.pathname === `/sources/${id}/${media[0].id}`,
			);
			await expect(
				page.locator(`img.object-contain[alt="${media[0].fileName}"]`),
			).toBeVisible();
			// Unmount the viewer before deleting its source and related data.
			await page.goto("about:blank");
		} finally {
			await apiRequest(page.request, "sources/delete", { id });
			await rm(directory, { recursive: true, force: true });
		}
	});
}

test("merging a PSD and a PNG renders the saved PSD composite", async ({
	page,
	client: request,
}) => {
	const name = `merge-${randomUUID()}.PSD`;
	const response = await request.post(`/api/sources/${E2E_SOURCE_ID}/media`, {
		multipart: {
			file: {
				name,
				mimeType: "image/vnd.adobe.photoshop",
				buffer: redPsd(24, 16),
			},
		},
	});
	await expect(response).toBeOK();
	const result = await apiRequest(request, "media/search", {
		sourceId: E2E_SOURCE_ID,
		params: {
			condition: {
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "fileName",
						operator: "equals",
						value: name,
					},
				],
			},
		},
	});
	const [psd] = mediaSearchResponseSchema.assert(await result.json()).media;
	try {
		await page.goto(sourcePath());
		await waitForAppHydration(page);
		await page.getByRole("button", { name: "複数選択", exact: true }).click();
		for (const id of [psd.id, E2E_PRIMARY_MEDIA_ID]) {
			await page.locator(`[data-media-id="${id}"]`).click();
		}
		await page.getByRole("button", { name: "画像を結合", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "画像を結合" });
		await expect(
			dialog.getByRole("button", { name: "結合して保存" }),
		).toBeEnabled();
		const pixel = await dialog
			.locator("canvas")
			.evaluate((canvas) =>
				canvas instanceof HTMLCanvasElement
					? Array.from(
							canvas.getContext("2d")?.getImageData(5, 5, 1, 1).data ?? [],
						)
					: [],
			);
		expect(pixel).toEqual([255, 0, 0, 255]);
	} finally {
		await page.goto("about:blank");
		await apiRequest(request, "media/delete", {
			sourceId: E2E_SOURCE_ID,
			mediaId: psd.id,
		});
	}
});
