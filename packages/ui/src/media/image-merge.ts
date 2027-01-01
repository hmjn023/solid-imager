export type MergeLayout = "horizontal" | "vertical" | "grid";
type Size = { width: number; height: number };

const MAX_PIXELS = 32_000_000;
const MAX_SIDE = 16_384;

export function exceedsMergeLimit(size: Size) {
	return (
		size.width > MAX_SIDE ||
		size.height > MAX_SIDE ||
		size.width * size.height > MAX_PIXELS
	);
}

// Every layout retains or enlarges each input. Reject impossible selections
// before requesting full-resolution images for an entire collection.
export function exceedsInputLimit(images: Size[]) {
	return (
		images.some(exceedsMergeLimit) ||
		images.reduce((area, image) => area + image.width * image.height, 0) >
			MAX_PIXELS
	);
}

// Use the same integer pixel boundaries for the preview and exported file.
export function mergeGeometry(
	images: Size[],
	layout: MergeLayout,
	gap: number,
	columns: number,
) {
	if (!images.length) return { width: 0, height: 0, rects: [] };
	const maxWidth = Math.max(...images.map((image) => image.width));
	const maxHeight = Math.max(...images.map((image) => image.height));
	const horizontal = layout === "horizontal";
	if (layout !== "grid") {
		let offset = 0;
		const rects = images.map((image) => {
			const width = horizontal
				? Math.max(1, Math.round((image.width * maxHeight) / image.height))
				: maxWidth;
			const height = horizontal
				? maxHeight
				: Math.max(1, Math.round((image.height * maxWidth) / image.width));
			const rect = {
				x: horizontal ? offset : 0,
				y: horizontal ? 0 : offset,
				width,
				height,
			};
			offset += (horizontal ? width : height) + gap;
			return rect;
		});
		return {
			width: horizontal ? offset - gap : maxWidth,
			height: horizontal ? maxHeight : offset - gap,
			rects,
		};
	}
	const cols = Math.min(images.length, columns);
	const rows = Math.ceil(images.length / cols);
	const rects = images.map((image, i) => {
		const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
		const width = Math.max(1, Math.round(image.width * scale));
		const height = Math.max(1, Math.round(image.height * scale));
		return {
			x: (i % cols) * (maxWidth + gap) + Math.floor((maxWidth - width) / 2),
			y:
				Math.floor(i / cols) * (maxHeight + gap) +
				Math.floor((maxHeight - height) / 2),
			width,
			height,
		};
	});
	return {
		width: cols * (maxWidth + gap) - gap,
		height: rows * (maxHeight + gap) - gap,
		rects,
	};
}

export function drawMerge(
	canvas: HTMLCanvasElement,
	images: HTMLImageElement[],
	geometry: ReturnType<typeof mergeGeometry>,
	background: string,
	preview = false,
) {
	const { width, height, rects } = geometry;
	const scale = preview ? Math.min(1, 1440 / Math.max(width, height)) : 1;
	canvas.width = Math.max(1, Math.round(width * scale));
	canvas.height = Math.max(1, Math.round(height * scale));
	const context = canvas.getContext("2d");
	if (!context) throw new Error();
	context.fillStyle = background;
	context.fillRect(0, 0, canvas.width, canvas.height);
	context.scale(canvas.width / width, canvas.height / height);
	context.imageSmoothingQuality = "high";
	rects.forEach(({ x, y, width: w, height: h }, i) =>
		context.drawImage(images[i], x, y, w, h),
	);
}

export async function exportMerge(
	images: HTMLImageElement[],
	geometry: ReturnType<typeof mergeGeometry>,
	background: string,
	format: "png" | "jpeg",
) {
	const canvas = document.createElement("canvas");
	try {
		drawMerge(canvas, images, geometry, background);
		const blob = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, `image/${format}`, 0.95),
		);
		if (!blob) throw new Error();
		return new File(
			[blob],
			`merged-${crypto.randomUUID?.() ?? Date.now()}.${format}`,
			{
				type: blob.type,
			},
		);
	} finally {
		canvas.width = 0;
	}
}
