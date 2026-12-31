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

export const resizeHandles = {
	top: "inset-x-0 -top-2 h-4 cursor-ns-resize",
	bottom: "inset-x-0 -bottom-2 h-4 cursor-ns-resize",
	left: "inset-y-0 -left-2 w-4 cursor-ew-resize",
	right: "inset-y-0 -right-2 w-4 cursor-ew-resize",
	topLeft: "-top-3 -left-3 size-6 cursor-nwse-resize",
	topRight: "-top-3 -right-3 size-6 cursor-nesw-resize",
	bottomLeft: "-bottom-3 -left-3 size-6 cursor-nesw-resize",
	bottomRight: "-bottom-3 -right-3 size-6 cursor-nwse-resize",
} as const;
export type BoxHandle = keyof typeof resizeHandles | "move";

export function dragRegionBox(
	box: Box,
	handle: BoxHandle,
	dx: number,
	dy: number,
	minimum: Pick<Box, "width" | "height">,
): Box {
	if (handle === "move")
		return fitRegionBox({ ...box, x: box.x + dx, y: box.y + dy }, minimum);
	const direction = handle.toLowerCase();
	const right = box.x + box.width,
		bottom = box.y + box.height;
	const x = direction.includes("left")
		? Math.max(0, Math.min(box.x + dx, right - minimum.width))
		: box.x;
	const y = direction.includes("top")
		? Math.max(0, Math.min(box.y + dy, bottom - minimum.height))
		: box.y;
	const width = direction.includes("right")
		? Math.min(1 - x, box.width + dx)
		: x === box.x
			? box.width
			: right - x;
	const height = direction.includes("bottom")
		? Math.min(1 - y, box.height + dy)
		: y === box.y
			? box.height
			: bottom - y;
	return fitRegionBox({ x, y, width, height }, minimum);
}
