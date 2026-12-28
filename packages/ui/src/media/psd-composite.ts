import { t } from "@solid-imager/i18n";
import type { BlendMode, Layer, Psd } from "ag-psd";

const BLENDS: Partial<Record<BlendMode, GlobalCompositeOperation>> = {
	multiply: "multiply",
	screen: "screen",
	overlay: "overlay",
	darken: "darken",
	lighten: "lighten",
	"color burn": "color-burn",
	"color dodge": "color-dodge",
	"linear dodge": "lighter",
	"hard light": "hard-light",
	"soft light": "soft-light",
	difference: "difference",
	exclusion: "exclusion",
	hue: "hue",
	saturation: "saturation",
	color: "color",
	luminosity: "luminosity",
};

function surface(width: number, height: number) {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d");
	if (!context) throw new Error(t("mediaViewer.layerError"));
	return context;
}

// PSD raster masks store coverage in the grayscale channel, not in alpha.
function applyMask(
	target: CanvasRenderingContext2D,
	mask: NonNullable<Layer["mask"]>,
) {
	if (!mask.canvas || mask.disabled) return;
	const context = surface(target.canvas.width, target.canvas.height);
	if (mask.defaultColor) {
		context.fillStyle = "white";
		context.fillRect(0, 0, context.canvas.width, context.canvas.height);
	}
	context.drawImage(mask.canvas, mask.left ?? 0, mask.top ?? 0);
	const pixels = context.getImageData(
		0,
		0,
		context.canvas.width,
		context.canvas.height,
	);
	for (let i = 0; i < pixels.data.length; i += 4)
		pixels.data[i + 3] = pixels.data[i];
	context.putImageData(pixels, 0, 0);
	target.globalAlpha = 1;
	target.globalCompositeOperation = "destination-in";
	target.drawImage(context.canvas, 0, 0);
	context.canvas.width = 0;
}

export function hasApproximateAppearance(layer: Layer) {
	return Boolean(
		layer.adjustment ||
		layer.effects ||
		layer.vectorMask ||
		(layer.blendMode &&
			layer.blendMode !== "normal" &&
			layer.blendMode !== "pass through" &&
			!BLENDS[layer.blendMode]) ||
		(layer.clipping &&
			(layer.mask || layer.children || layer.blendMode !== "normal")),
	);
}

export function compositePsd(psd: Psd, changed: ReadonlySet<Layer>) {
	const { width, height } = psd;
	const visible = (layer: Layer) =>
		Boolean(layer.hidden) === changed.has(layer);
	function paint(target: CanvasRenderingContext2D, layers: Layer[]) {
		// ag-psd returns siblings in paint order, bottom first.
		for (let i = 0; i < layers.length; i++) {
			const layer = layers[i];
			if (!visible(layer) || layer.clipping) continue;
			const clipped = layers[i + 1]?.clipping;
			const opacity = (layer.opacity ?? 1) * (layer.fillOpacity ?? 1);
			const masked = layer.mask?.canvas && !layer.mask.disabled;
			if (
				layer.children &&
				layer.blendMode === "pass through" &&
				opacity === 1 &&
				!masked &&
				!clipped
			) {
				paint(target, layer.children);
				continue;
			}
			let image = layer.canvas;
			let left = layer.left ?? 0;
			let top = layer.top ?? 0;
			if (layer.children || masked || clipped) {
				const group = surface(width, height);
				if (layer.children) paint(group, layer.children);
				else if (image) group.drawImage(image, left, top);
				if (layer.mask) applyMask(group, layer.mask);
				while (layers[i + 1]?.clipping) {
					const child = layers[++i];
					if (!visible(child) || !child.canvas) continue;
					group.globalCompositeOperation = "source-atop";
					group.globalAlpha = (child.opacity ?? 1) * (child.fillOpacity ?? 1);
					group.drawImage(child.canvas, child.left ?? 0, child.top ?? 0);
				}
				image = group.canvas;
				left = top = 0;
			}
			if (!image) continue;
			target.globalAlpha = opacity;
			target.globalCompositeOperation =
				BLENDS[layer.blendMode ?? "normal"] ?? "source-over";
			target.drawImage(image, left, top);
			if (image !== layer.canvas) image.width = 0;
		}
	}
	const output = surface(width, height);
	paint(output, psd.children ?? []);
	return new Promise<Blob>((resolve, reject) =>
		output.canvas.toBlob((blob) => {
			output.canvas.width = 0;
			if (blob) resolve(blob);
			else reject(new Error(t("mediaViewer.layerError")));
		}),
	);
}
