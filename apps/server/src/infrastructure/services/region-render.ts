import { createClient, type ClientOptions } from "@solid-imager/client";
import { appContract } from "@solid-imager/core/contract";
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
export function remoteCropUrl(baseUrl: string) {
	const url = baseUrl.trim();
	if (!url) return undefined;
	try {
		const host = new URL(url).hostname;
		return host === "localhost" ||
			host === "127.0.0.1" ||
			host === "[::1]" ||
			host === "0.0.0.0"
			? undefined
			: url;
	} catch {
		return undefined;
	}
}

export function segmentLocal(imagePath: string, options: NapiInferenceOptions) {
	return inferenceLifecycle.run("segmentation", async () =>
		nativeInferenceProcess.call(
			"segmentPngBase64",
			imagePath,
			undefined,
			options,
		),
	);
}

export async function cropDetection(
	imagePath: string,
	det: { bbox: NapiBBox; label: string; score: number },
	idx: number,
	transparent: boolean,
	inferenceOptions: NapiInferenceOptions,
	remote?: ClientOptions,
) {
	const { x1, y1, x2, y2 } = det.bbox;
	const w = Math.round(x2 - x1);
	const h = Math.round(y2 - y1);

	let imageBase64: string;

	const crop = sharp(imagePath)
		.autoOrient()
		.extract({
			left: Math.round(x1),
			top: Math.round(y1),
			width: w,
			height: h,
		});
	if (!transparent) {
		imageBase64 = (await crop.webp().toBuffer()).toString("base64");
	} else if (remote) {
		const file = new File(
			[new Uint8Array(await crop.png().toBuffer())],
			"region.png",
			{ type: "image/png" },
		);
		const client = createClient(appContract, remote);
		const result = await client.ai.segmentRegion({ file });
		const metadata = await sharp(
			Buffer.from(result.imageBase64, "base64"),
		).metadata();
		if (
			metadata.format !== "png" ||
			!metadata.hasAlpha ||
			metadata.width !== w ||
			metadata.height !== h
		)
			throw new Error("Invalid remote segmentation PNG");
		imageBase64 = result.imageBase64;
	} else {
		const cropPath = path.join(tmpdir(), `crop-seg-${crypto.randomUUID()}.png`);
		try {
			await crop.png().toFile(cropPath);
			imageBase64 = await segmentLocal(cropPath, inferenceOptions);
		} finally {
			await Bun.file(cropPath)
				.delete()
				.catch(() => {});
		}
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
	const { ai } = services.getConfigService().getConfig();
	const url = transparent ? remoteCropUrl(ai.baseUrl) : undefined;
	const crop = await cropDetection(
		source.fullPath,
		{ bbox, label: row.label ?? "", score: row.score ?? 0 },
		0,
		transparent,
		createNativeInferenceOptions(ai),
		url ? { url, timeoutMs: ai.timeoutMs } : undefined,
	);
	await verifySource(source);
	return { ...crop, regionId: row.id };
}
