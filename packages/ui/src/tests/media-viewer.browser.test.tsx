import { t } from "@solid-imager/i18n";
import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { MediaViewer } from "../media/media-viewer";
import { renderComponent } from "./render-component";

const onePixelImage =
	"data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";

test("shows retry when the browser cannot decode a resolved image URL", async ({
	onTestFinished,
}) => {
	const getUrl = vi
		.fn<() => string>()
		.mockReturnValueOnce("data:image/png;base64,AAAA")
		.mockReturnValueOnce(onePixelImage);
	onTestFinished(
		renderComponent(() => (
			<MediaViewer fileName="preview.png" source={{ type: "image", getUrl }} />
		)),
	);

	await expect
		.element(page.getByText(t("mediaViewer.imagePreviewUnavailable")))
		.toBeVisible();
	await page.getByRole("button", { name: t("actions.retry") }).click();
	const image = page.getByRole("img", { name: "preview.png" });
	await expect
		.poll(() => {
			const element = image.query();
			return element instanceof HTMLImageElement ? element.naturalWidth : 0;
		})
		.toBe(1);
	expect(getUrl).toHaveBeenCalledTimes(2);
});

test("keeps the sample available when the full-size image fails to decode", async ({
	onTestFinished,
}) => {
	onTestFinished(
		renderComponent(() => (
			<MediaViewer
				fileName="sample.gif"
				source={{
					type: "image",
					url: onePixelImage,
					originalUrl: "data:image/png;base64,AAAA",
				}}
			/>
		)),
	);
	await page
		.getByRole("button", {
			name: t("mediaViewer.openValueImageViewer", { value0: "sample.gif" }),
		})
		.click();
	const image = page
		.getByRole("dialog")
		.getByRole("img", { name: "sample.gif" });
	await expect.element(image).toHaveAttribute("src", onePixelImage);
	await expect
		.poll(() => {
			const element = image.element();
			return element instanceof HTMLImageElement ? element.naturalWidth : 0;
		})
		.toBe(1);
});

test("reflects fullscreen changes in the viewer button", async ({
	onTestFinished,
}) => {
	onTestFinished(
		renderComponent(() => (
			<MediaViewer
				fileName="sample.gif"
				source={{ type: "image", url: onePixelImage }}
			/>
		)),
	);
	await page
		.getByRole("button", {
			name: t("mediaViewer.openValueImageViewer", { value0: "sample.gif" }),
		})
		.click();
	const enter = page.getByRole("button", {
		name: t("mediaViewer.enterFullscreen"),
	});
	await expect.element(enter).toHaveAttribute("aria-pressed", "false");
	const icon = enter.element().querySelector("svg")?.innerHTML;
	await enter.click();
	const exit = page.getByRole("button", {
		name: t("mediaViewer.exitFullscreen"),
	});
	await expect.element(exit).toHaveAttribute("aria-pressed", "true");
	expect(exit.element().querySelector("svg")?.innerHTML).not.toBe(icon);
	await exit.click();
	await expect.element(enter).toHaveAttribute("aria-pressed", "false");
});
