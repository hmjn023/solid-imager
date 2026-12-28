import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mediaContentPath, mediaPreviewPath } from "@solid-imager/core/http";
import { getContentTypeFromExtension } from "@solid-imager/core/media/files";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalImageProcessor } from "@solid-imager/backend/processing/image-processor";

const IMAGE_WIDTH = 12;
const IMAGE_HEIGHT = 8;

describe("LocalImageProcessor image format fallback", () => {
	let tempDirectory: string;
	const imageProcessor = new LocalImageProcessor();

	beforeEach(async () => {
		tempDirectory = await fs.mkdtemp(
			path.join(os.tmpdir(), "solid-imager-image-processor-"),
		);
		vi.spyOn(Bun, "file").mockImplementation(() => {
			throw new Error("Bun.Image cannot decode this format");
		});
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await fs.rm(tempDirectory, { recursive: true, force: true });
	});

	async function createFixture(extension: ".svg" | ".tiff") {
		const inputPath = path.join(tempDirectory, `input${extension}`);
		if (extension === ".svg") {
			await fs.writeFile(
				inputPath,
				`<svg xmlns="http://www.w3.org/2000/svg" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}"><rect width="100%" height="100%" fill="red"/></svg>`,
			);
		} else {
			await sharp({
				create: {
					width: IMAGE_WIDTH,
					height: IMAGE_HEIGHT,
					channels: 3,
					background: { r: 255, g: 0, b: 0 },
				},
			})
				.tiff()
				.toFile(inputPath);
		}
		return inputPath;
	}

	it("reads an uncompressed RGB PSD and resizes its saved composite", async () => {
		const input = path.join(tempDirectory, "image.PSD");
		const output = path.join(tempDirectory, "thumb.webp");
		// Version 1, three 8-bit RGB planes, empty resource and layer sections.
		const psd = Buffer.alloc(40 + IMAGE_WIDTH * IMAGE_HEIGHT * 3);
		psd.write("8BPS");
		psd.writeUInt16BE(1, 4);
		psd.writeUInt16BE(3, 12);
		psd.writeUInt32BE(IMAGE_HEIGHT, 14);
		psd.writeUInt32BE(IMAGE_WIDTH, 18);
		psd.writeUInt16BE(8, 22);
		psd.writeUInt16BE(3, 24);
		psd.fill(255, 40, 40 + IMAGE_WIDTH * IMAGE_HEIGHT);
		await fs.writeFile(input, psd);
		expect(await imageProcessor.getDimensions(input)).toEqual({
			width: 12,
			height: 8,
		});
		await imageProcessor.generateThumbnail(input, output, 6, 80);
		expect(await sharp(output).metadata()).toMatchObject({
			format: "webp",
			width: 6,
			height: 4,
		});
		expect((await sharp(output).raw().toBuffer())[0]).toBeGreaterThan(240);
		expect(await fs.readFile(input)).toEqual(psd);
	});

	it("requests PNG only for PSD previews and keeps original URLs intact", () => {
		const media = {
			mediaSourceId: "s",
			id: "m",
			fileName: "image.PSD",
			modifiedAt: new Date(123),
		};
		const original = mediaContentPath("s", "m", media.modifiedAt);
		expect(getContentTypeFromExtension(media.fileName)).toBe(
			"image/vnd.adobe.photoshop",
		);
		expect(mediaPreviewPath(media)).toBe(original + "&preview=png");
		expect(mediaPreviewPath({ ...media, modifiedAt: undefined })).toBe(
			mediaContentPath("s", "m") + "?preview=png",
		);
		expect(mediaPreviewPath({ ...media, fileName: "image.jpg" })).toBe(
			original,
		);
	});

	it.each([".svg", ".tiff"] as const)(
		"uses sharp fallback for %s dimensions and thumbnails",
		async (extension) => {
			const inputPath = await createFixture(extension);
			const outputPath = path.join(tempDirectory, "thumbnail.webp");

			await expect(imageProcessor.getDimensions(inputPath)).resolves.toEqual({
				width: IMAGE_WIDTH,
				height: IMAGE_HEIGHT,
			});

			await imageProcessor.generateThumbnail(
				inputPath,
				outputPath,
				IMAGE_WIDTH,
				80,
			);

			const outputMetadata = await sharp(outputPath).metadata();
			expect(outputMetadata.format).toBe("webp");
			expect(outputMetadata.width).toBe(IMAGE_WIDTH);
			expect(outputMetadata.height).toBe(IMAGE_HEIGHT);
		},
	);
});
