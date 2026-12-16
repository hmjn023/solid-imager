import path from "node:path";
import { tmpdir } from "node:os";
import type { NapiInferenceOptions } from "dghs-imgutils-rs";
import type { NapiBBox, RegionRef } from "@solid-imager/core/tagging";
import { assertRegion } from "@solid-imager/db";
import sharp from "sharp";
import { nativeInferenceProcess } from "../ai/native-inference-process";
import { inferenceLifecycle } from "../ai/inference-lifecycle";
import { createNativeInferenceOptions } from "../ai/inference-options";
import { services } from "../service-registry";
import { db } from "../db";
import { type regionSource, verifySource } from "./region-source";
export async function cropDetection(
	imagePath: string,
	det: { bbox: NapiBBox; label: string; score: number },
	idx: number,
	transparent: boolean,
	inferenceOptions: NapiInferenceOptions,
) {
	const { x1, y1, x2, y2 } = det.bbox;
	const w = Math.round(x2 - x1);
	const h = Math.round(y2 - y1);

	let imageBase64: string;

	if (transparent) {
		const cropPath = path.join(
			tmpdir(),
			`crop-seg-${Date.now()}-${idx}-${Math.random().toString(36).slice(2)}.png`,
		);
		await sharp(imagePath)
			.autoOrient()
			.extract({
				left: Math.round(x1),
				top: Math.round(y1),
				width: w,
				height: h,
			})
			.png()
			.toFile(cropPath);
		try {
			imageBase64 = await inferenceLifecycle.run("segmentation", async () =>
				nativeInferenceProcess.call(
					"segmentPngBase64",
					cropPath,
					undefined,
					inferenceOptions,
				),
			);
		} finally {
			await Bun.file(cropPath)
				.delete()
				.catch(() => {});
		}
	} else {
		const cropBuffer = await sharp(imagePath)
			.autoOrient()
			.extract({
				left: Math.round(x1),
				top: Math.round(y1),
				width: w,
				height: h,
			})
			.webp()
			.toBuffer();
		imageBase64 = cropBuffer.toString("base64");
	}

	return {
		index: idx,
		bbox: { x1, y1, x2, y2 },
		label: det.label,
		score: det.score,
		imageBase64,
		width: w,
		height: h,
		format: transparent ? ("png" as const) : ("webp" as const),
	};
}

export async function render(
	source: Awaited<ReturnType<typeof regionSource>>,
	input: RegionRef,
	transparent: boolean,
) {
	const row = await assertRegion(db, source, input);
	const { x, y, width, height } = row;
	if (x === null || y === null || !width || !height)
		throw new Error("Missing region coordinates");
	// Quantizing normalized edges can round both halves of a one-pixel box to the same pixel.
	const x1 = Math.min(source.width - 1, Math.round(x * source.width));
	const y1 = Math.min(source.height - 1, Math.round(y * source.height));
	const bbox = {
		x1,
		y1,
		x2: Math.max(x1 + 1, Math.round((x + width) * source.width)),
		y2: Math.max(y1 + 1, Math.round((y + height) * source.height)),
	};
	const crop = await cropDetection(
		source.fullPath,
		{ bbox, label: row.label ?? "", score: row.score ?? 0 },
		0,
		transparent,
		createNativeInferenceOptions(services.getConfigService().getConfig().ai),
	);
	await verifySource(source);
	return { ...crop, regionId: row.id };
}
