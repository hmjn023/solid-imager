import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FIXTURES_DIR } from "~/tests/paths";
import { initServices } from "~/infrastructure/bootstrap";
import { db } from "@solid-imager/backend/db";
import {
	type MediaSource,
	mediaSources,
	medias,
} from "@solid-imager/db/schema";
import { services } from "@solid-imager/backend/service-registry";
import {
	JobRepository,
	MediaProcessingRepository as states,
} from "@solid-imager/backend/db/repositories";
import { vi } from "vitest";
import { MediaService } from "@solid-imager/backend/services/media-service";

const TEST_TIMEOUT = 15_000;

describe("registerExistingMedia Integration", () => {
	let mediaSource: MediaSource;
	const testImageName = "test-register-image.png";
	let tempSourceDir: string;

	beforeAll(initServices);

	beforeEach(async () => {
		// Create a temporary directory for the media source
		tempSourceDir = await fs.mkdtemp(
			path.join(FIXTURES_DIR, "test-source-register-"),
		);

		// Create a dummy image file (1x1 red PNG)
		const imagePath = path.join(tempSourceDir, testImageName);
		const dummyPngBase64 =
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
		await fs.writeFile(imagePath, Buffer.from(dummyPngBase64, "base64"));

		// Insert a media source
		[mediaSource] = await db
			.insert(mediaSources)
			.values({
				name: "Test Register Source",
				type: "local",
				connectionInfo: { path: tempSourceDir },
			})
			.returning();
	});

	afterEach(async () => {
		await db.delete(mediaSources);
		await db.delete(medias);

		// Clean up temp directory
		if (tempSourceDir) {
			await fs.rm(tempSourceDir, {
				recursive: true,
				force: true,
			});
		}
	});

	it(
		"should register existing media files from the directory",
		async () => {
			await MediaService.registerExistingMedia(mediaSource.id, tempSourceDir);

			// Verify media was added to DB
			const ExpectedWidth = 1;
			const ExpectedHeight = 1;
			const mediaList = await MediaService.getAllMedia(mediaSource.id);
			expect(mediaList).toHaveLength(1);
			expect(mediaList[0].fileName).toBe(testImageName);
			expect(mediaList[0].width).toBe(ExpectedWidth);
			expect(mediaList[0].height).toBe(ExpectedHeight);

			expect(await JobRepository.findPending(10)).toEqual([]);
			const worker = services.getJobWorker();
			worker.start();
			try {
				await vi.waitFor(
					async () => {
						expect(
							(await states.list(mediaList[0].id)).map((row) => [
								row.input.task.kind,
								row.status,
							]),
						).toEqual([
							["metadata", "ready"],
							["thumbnail", "ready"],
						]);
					},
					{ timeout: 8000 },
				);
			} finally {
				worker.stop();
			}

			// Verify thumbnail generation
			const storageConfig = services.getConfigService().getConfig().storage;
			const thumbnailPath = path.join(
				storageConfig.thumbnailDir,
				mediaSource.id,
				`${mediaList[0].id}.webp`,
			);

			// Both sizes must exist before the worker reports ready.
			await fs.access(thumbnailPath);
			await fs.access(
				path.join(
					storageConfig.thumbnailDir,
					mediaSource.id,
					"256",
					`${mediaList[0].id}.webp`,
				),
			);
		},
		TEST_TIMEOUT,
	);

	it("should not register duplicate media files", async () => {
		// First registration
		await MediaService.registerExistingMedia(mediaSource.id, tempSourceDir);

		// Second registration
		await MediaService.registerExistingMedia(mediaSource.id, tempSourceDir);

		// Verify no duplicates
		const mediaList = await MediaService.getAllMedia(mediaSource.id);
		expect(mediaList).toHaveLength(1);
	});
});
