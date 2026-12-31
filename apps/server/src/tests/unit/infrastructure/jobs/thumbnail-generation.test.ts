import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	thumbnailDir: "",
	generateThumbnail: vi.fn(),
}));

vi.mock("@solid-imager/backend/processing/image-processor", () => ({
	ImageProcessor: { generateThumbnail: mocks.generateThumbnail },
}));
vi.mock("@solid-imager/backend/db/repositories", () => ({
	DrizzleSourceRepository: {},
	MediaRepository: {},
}));
vi.mock("@solid-imager/backend/service-registry", () => ({
	services: {
		getConfigService: () => ({
			getConfig: () => ({
				storage: {
					thumbnailDir: mocks.thumbnailDir,
					thumbnailSize: 512,
					thumbnailQuality: 80,
				},
			}),
		}),
	},
}));
vi.mock("@solid-imager/backend/events/realtime-event-bus", () => ({
	RealtimeEventBus: { publishJob: vi.fn() },
}));

import {
	getThumbnailPath,
	stageThumbnails,
} from "@solid-imager/backend/jobs/thumbnails";

const mediaSourceId = "11111111-1111-4111-8111-111111111111";
const mediaId = "22222222-2222-4222-8222-222222222222";
const sourceTimestamp = new Date("2026-01-01T00:00:00.123Z");
const cachedTimestamp = new Date("2025-01-01T00:00:00.456Z");

describe("thumbnail generation publication", () => {
	let directory: string;
	let inputPath: string;
	let outputPath: string;

	beforeEach(async () => {
		vi.clearAllMocks();
		directory = await fs.mkdtemp(path.join(tmpdir(), "thumbnail-generation-"));
		const sourcePath = path.join(directory, "source");
		mocks.thumbnailDir = path.join(directory, "thumbnails");
		await fs.mkdir(sourcePath);
		inputPath = path.join(sourcePath, "video.mp4");
		await fs.writeFile(inputPath, "original video");
		await fs.utimes(inputPath, sourceTimestamp, sourceTimestamp);
		outputPath = getThumbnailPath(mediaSourceId, mediaId, 512);
		await fs.mkdir(path.dirname(outputPath), { recursive: true });
		await fs.writeFile(outputPath, "previous thumbnail");
		await fs.utimes(outputPath, cachedTimestamp, cachedTimestamp);
		mocks.generateThumbnail.mockReset();
	});

	afterEach(async () => {
		await fs.rm(directory, { recursive: true, force: true });
	});

	async function expectOriginalPreserved() {
		expect(await fs.readFile(outputPath, "utf8")).toBe("previous thumbnail");
		expect((await fs.stat(outputPath)).mtime.getTime()).toBe(
			cachedTimestamp.getTime(),
		);
		expect((await fs.readdir(path.dirname(outputPath))).sort()).toEqual(
			[`${mediaId}.webp`, "256"].sort(),
		);
	}

	it("discards both private candidates when the input changes while rendering the small thumbnail", async () => {
		const small = getThumbnailPath(mediaSourceId, mediaId, 256);
		await fs.mkdir(path.dirname(small), { recursive: true });
		await fs.writeFile(small, "previous small");
		mocks.generateThumbnail.mockImplementation(
			async (from: string, to: string, size: number) => {
				await fs.copyFile(from, to);
				if (size === 256) await fs.appendFile(inputPath, "changed");
			},
		);
		await expect(
			stageThumbnails(inputPath, mediaSourceId, mediaId, "test"),
		).rejects.toThrow("Media changed during thumbnail generation");
		expect(await fs.readFile(outputPath, "utf8")).toBe("previous thumbnail");
		expect(await fs.readFile(small, "utf8")).toBe("previous small");
		expect((await fs.readdir(path.dirname(outputPath))).sort()).toEqual(
			[`${mediaId}.webp`, "256"].sort(),
		);
	});

	it("stages both sizes with source timestamps and leaves the cache intact until publication", async () => {
		mocks.generateThumbnail.mockImplementation(
			async (from: string, to: string) => fs.copyFile(from, to),
		);
		const pair = await stageThumbnails(
			inputPath,
			mediaSourceId,
			mediaId,
			crypto.randomUUID(),
		);
		try {
			expect(mocks.generateThumbnail.mock.calls.map((call) => call[2])).toEqual(
				[512, 256],
			);
			for (const [, candidate] of mocks.generateThumbnail.mock.calls) {
				expect(await fs.readFile(candidate, "utf8")).toBe("original video");
				expect((await fs.stat(candidate)).mtime.getTime()).toBe(
					sourceTimestamp.getTime(),
				);
			}
			expect(await fs.readFile(outputPath, "utf8")).toBe("previous thumbnail");
		} finally {
			await pair.cleanup();
		}
		await expectOriginalPreserved();
	});
	it.each(["error", "change", "replace"])(
		"keeps the cached file after a render %s and permits a retry",
		async (action) => {
			mocks.generateThumbnail
				.mockImplementation(async (from: string, to: string) =>
					fs.copyFile(from, to),
				)
				.mockImplementationOnce(async (from: string, to: string) => {
					if (action === "error") throw new Error("decode failed");
					await fs.copyFile(from, to);
					if (action === "change") await fs.appendFile(inputPath, "changed");
					else {
						const replacement = inputPath + ".new";
						await fs.writeFile(replacement, "replaced video");
						await fs.utimes(replacement, sourceTimestamp, sourceTimestamp);
						await fs.rename(replacement, inputPath);
					}
				});
			await expect(
				stageThumbnails(inputPath, mediaSourceId, mediaId, crypto.randomUUID()),
			).rejects.toThrow(action === "error" ? "decode failed" : "Media changed");
			await expectOriginalPreserved();
			const retry = await stageThumbnails(
				inputPath,
				mediaSourceId,
				mediaId,
				crypto.randomUUID(),
			);
			await retry.cleanup();
			await expectOriginalPreserved();
		},
	);
});
