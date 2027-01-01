import { t } from "@solid-imager/i18n";
import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { PixivPageImports } from "../external-viewer/pixiv-page-imports";
import { renderComponent } from "./render-component";

test("submits only the Pixiv pages still selected after toggling", async ({
	onTestFinished,
}) => {
	const pages = [0, 1].map((index) => ({
		preview: `https://i.pximg.net/img-master/img/1_p${index}.jpg`,
		original: `https://i.pximg.net/img-original/img/1_p${index}.jpg`,
		width: 100,
		height: 100,
	}));
	const add = vi.fn(async () => {});
	onTestFinished(
		renderComponent(() => (
			<PixivPageImports
				artwork={{
					id: 1,
					title: "Example",
					author: "Artist",
					userId: "2",
					thumbnail: null,
					pageCount: pages.length,
					pages,
					tags: [],
					createdAt: "2026-01-01T00:00:00Z",
					isAnimation: false,
				}}
				apiBase={location.origin}
				imports={{
					state: () => undefined,
					add,
					addBatch: vi.fn(),
					pixivQueued: () => false,
					clearCancelled: vi.fn(),
					onConnected: async () => {},
				}}
			/>
		)),
	);
	await page
		.getByRole("button", { name: t("pixivArtworkDetail.choosePages") })
		.click();
	const boxes = page.getByRole("checkbox");
	await boxes.nth(0).click();
	await boxes.nth(1).click();
	await boxes.nth(0).click();
	await expect.element(boxes.nth(0)).not.toBeChecked();
	await expect.element(boxes.nth(1)).toBeChecked();
	await page
		.getByRole("button", {
			name: t("pixivArtworkDetail.addSelectedPages", { count: 1 }),
		})
		.click();
	expect(add).toHaveBeenCalledWith([
		expect.objectContaining({ targetUrl: pages[1].original }),
	]);
});
