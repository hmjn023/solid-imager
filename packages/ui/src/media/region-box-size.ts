import type { MediaRegion } from "@solid-imager/core/tagging";

type Box = MediaRegion["box"];

// Round up to the editor's precision (hundredths of a percent).
export function minimumRegionSize(width: number, height: number) {
	const minimum = (pixels: number) => Math.ceil(10000 / pixels) / 10000;
	return { width: minimum(width), height: minimum(height) };
}

export function fitRegionBox(
	box: Box,
	minimum: Pick<Box, "width" | "height">,
): Box {
	const width = Math.max(minimum.width, Math.min(box.width, 1));
	const height = Math.max(minimum.height, Math.min(box.height, 1));
	return {
		width,
		height,
		x: Math.max(0, Math.min(box.x, 1 - width)),
		y: Math.max(0, Math.min(box.y, 1 - height)),
	};
}
