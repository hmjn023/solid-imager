import { expect, test } from "vitest";
import { drawMerge, exportMerge, mergeGeometry } from "../media/image-merge";

async function swatch(color: string) {
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = 2;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error();
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, 2, 2);
	const image = new Image();
	image.src = canvas.toDataURL();
	await image.decode();
	return image;
}

test("preview and PNG keep the same image order, gap and background", async () => {
	const images = await Promise.all([swatch("red"), swatch("blue")]);
	const geometry = mergeGeometry(images, "horizontal", 1, 2);
	const preview = document.createElement("canvas");
	drawMerge(preview, images, geometry, "white", true);
	const file = await exportMerge(images, geometry, "white", "png");
	expect(file.type).toBe("image/png");
	const bitmap = await createImageBitmap(file);
	try {
		expect([bitmap.width, bitmap.height]).toEqual([5, 2]);
		const result = document.createElement("canvas").getContext("2d");
		if (!result) throw new Error();
		result.drawImage(bitmap, 0, 0);
		const pixels = result.getImageData(0, 0, 5, 2).data;
		expect(pixels).toEqual(
			preview.getContext("2d")?.getImageData(0, 0, 5, 2).data,
		);
		expect(Array.from(pixels.slice(4, 16))).toEqual([
			255, 0, 0, 255, 255, 255, 255, 255, 0, 0, 255, 255,
		]);
	} finally {
		bitmap.close();
	}
});
