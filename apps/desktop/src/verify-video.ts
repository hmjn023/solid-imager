import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { LocalImageProcessor } from "@solid-imager/backend/processing/image-processor";
import { convertUgoiraToMp4 } from "@solid-imager/backend/services/ugoira-converter";
import { zipSync } from "fflate";
import sharp from "sharp";

export async function verifyVideoTools(directory: string) {
	const scratch = await mkdtemp(join(directory, "video-"));
	const path = process.env.PATH;
	try {
		process.env.PATH = scratch;
		const frame = (background: string) =>
			sharp({ create: { width: 96, height: 64, channels: 3, background } })
				.png()
				.toBuffer();
		const zip = join(scratch, "frames.zip");
		const movie = join(scratch, "animation.mp4");
		const thumb = join(scratch, "preview.webp");
		await Bun.write(
			zip,
			zipSync({
				"000000.png": await frame("red"),
				"000001.png": await frame("blue"),
			}),
		);
		await convertUgoiraToMp4(zip, movie, [
			{ file: "000000.png", delay: 500 },
			{ file: "000001.png", delay: 500 },
		]);
		const processor = new LocalImageProcessor();
		assert.deepEqual(await processor.getDimensions(movie), {
			width: 96,
			height: 64,
		});
		await processor.generateThumbnail(movie, thumb, 48, 85);
		const result = await sharp(thumb).metadata();
		assert.deepEqual(
			[result.format, result.width, result.height],
			["webp", 48, 32],
		);
		console.log(
			"PASS bundled FFmpeg and FFprobe: ugoira ZIP → MP4 → WebP without system tools",
		);
	} finally {
		if (path === undefined) delete process.env.PATH;
		else process.env.PATH = path;
		await rm(scratch, { recursive: true, force: true });
	}
}
