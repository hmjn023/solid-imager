import { t } from "@solid-imager/i18n";
import { writePsd } from "ag-psd";
import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { MediaViewer } from "../media/media-viewer";
import { renderComponent } from "./render-component";

function square(color: string) {
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = 8;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("Canvas unavailable");
	context.fillStyle = color;
	context.fillRect(0, 0, 8, 8);
	return canvas;
}

test("toggles PSD layers and groups, keeps the source intact and restores the saved preview", async ({
	onTestFinished,
}) => {
	const red = square("red");
	const original = red.toDataURL();
	const file = writePsd({
		width: 8,
		height: 8,
		canvas: red,
		children: [
			{ name: "Background", canvas: square("blue") },
			{
				name: "Group",
				children: [
					{ name: "Red", canvas: red },
					{ name: "Green", hidden: true, canvas: square("lime") },
				],
			},
		],
	});
	const load = vi.fn(async () => new Response(file));
	onTestFinished(
		renderComponent(() => (
			<MediaViewer
				fileName="art.PSD"
				source={{ type: "image", url: original }}
				loadPsd={load}
			/>
		)),
	);
	const image = page.getByRole("img", { name: "art.PSD" });
	const pixel = async () => {
		const element = image.query();
		if (!(element instanceof HTMLImageElement) || !element.naturalWidth) return;
		await element.decode();
		if (!element.isConnected) return;
		const context = square("black").getContext("2d");
		if (!context) throw new Error("Canvas unavailable");
		context.drawImage(element, 0, 0);
		return [...context.getImageData(0, 0, 1, 1).data];
	};
	expect(load).not.toHaveBeenCalled();
	await page.getByRole("button", { name: t("mediaViewer.layers") }).click();
	const green = page.getByRole("checkbox", { name: "Green" });
	const group = page.getByRole("checkbox", { name: "Group" });
	await expect.element(green).not.toBeChecked();
	await green.click();
	await expect.poll(pixel, { timeout: 5000 }).toEqual([0, 255, 0, 255]);
	await group.click();
	await expect.poll(pixel, { timeout: 5000 }).toEqual([0, 0, 255, 255]);
	await expect.element(green).toBeChecked();
	const preview = image.element().getAttribute("src");
	if (!preview) throw new Error("Missing composed image");
	const layers = page.getByRole("button", { name: t("mediaViewer.layers") });
	await layers.click();
	await page
		.getByRole("button", {
			name: t("mediaViewer.openValueImageViewer", { value0: "art.PSD" }),
		})
		.click();
	const dialog = page.getByRole("dialog");
	await expect
		.element(dialog.getByRole("img", { name: "art.PSD" }))
		.toHaveAttribute("src", preview);
	await dialog.getByRole("button", { name: t("actions.close") }).click();
	await layers.click();
	await group.click();
	await expect.poll(pixel, { timeout: 5000 }).toEqual([0, 255, 0, 255]);
	await page
		.getByRole("button", { name: t("mediaViewer.resetLayers") })
		.click();
	await expect.element(image).toHaveAttribute("src", original);
	await expect.element(green).not.toBeChecked();
	expect(load).toHaveBeenCalledTimes(1);
});

test("keeps the saved image available if the PSD cannot be read", async ({
	onTestFinished,
}) => {
	const original = square("blue").toDataURL();
	const load = vi.fn(async () => new Response(new ArrayBuffer(10)));
	onTestFinished(
		renderComponent(() => (
			<MediaViewer
				fileName="invalid.psd"
				source={{ type: "image", url: original }}
				loadPsd={load}
			/>
		)),
	);
	await page.getByRole("button", { name: t("mediaViewer.layers") }).click();
	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent(t("mediaViewer.layerError"));
	await expect
		.element(page.getByRole("img", { name: "invalid.psd" }))
		.toHaveAttribute("src", original);
	await page.getByRole("button", { name: t("actions.retry") }).click();
	await expect.poll(() => load.mock.calls.length).toBe(2);
});
