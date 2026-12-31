import { t } from "@solid-imager/i18n";
import { expect, test, vi } from "vitest";
import { commands, page } from "vitest/browser";
import { VideoPlayer } from "../media/video-player";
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
	// Fullscreen requires a trusted user gesture in Chromium.
	await commands.activateButton(t("mediaViewer.enterFullscreen"));
	const exit = page.getByRole("button", {
		name: t("mediaViewer.exitFullscreen"),
	});
	await expect.element(exit).toHaveAttribute("aria-pressed", "true");
	expect(exit.element().querySelector("svg")?.innerHTML).not.toBe(icon);
	await commands.activateButton(t("mediaViewer.exitFullscreen"));
	await expect.element(enter).toHaveAttribute("aria-pressed", "false");
});

test("does not request the fallback for an already decoded original", async ({
	onTestFinished,
}) => {
	const warm = new Image();
	warm.src = onePixelImage;
	await warm.decode();
	const inserted: string[] = [];
	const observer = new MutationObserver((records) => {
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (node instanceof HTMLImageElement) inserted.push(node.src);
				if (node instanceof Element) {
					for (const image of node.querySelectorAll("img"))
						inserted.push(image.src);
				}
			}
		}
	});
	observer.observe(document.body, { childList: true, subtree: true });
	onTestFinished(() => observer.disconnect());
	const fallback = onePixelImage + "#fallback";
	onTestFinished(
		renderComponent(() => (
			<MediaViewer
				fileName="warm.gif"
				placeholderUrl={fallback}
				source={{ type: "image", url: onePixelImage }}
			/>
		)),
	);
	await expect
		.element(page.getByRole("img", { name: "warm.gif" }))
		.toBeVisible();
	await new Promise<void>((resolve) =>
		requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
	);
	expect(inserted).toContain(onePixelImage);
	expect(inserted).not.toContain(fallback);
});

test("stops playback and resets the native video request on disposal", () => {
	const dispose = renderComponent(() => (
		<VideoPlayer fileName="preview.mp4" src="data:video/mp4;base64,AAAA" />
	));
	const video = document.querySelector("video");
	if (!video) {
		dispose();
		throw new Error("Missing video element");
	}
	const pause = vi.spyOn(video, "pause");
	const load = vi.spyOn(video, "load");
	dispose();
	expect(pause).toHaveBeenCalled();
	expect(video.hasAttribute("src")).toBe(false);
	expect(load).toHaveBeenCalled();
});

declare module "vitest/browser" {
	interface BrowserCommands {
		activateButton(name: string): Promise<void>;
	}
}
