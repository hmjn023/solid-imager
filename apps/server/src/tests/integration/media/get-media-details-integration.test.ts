import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FIXTURES_DIR } from "~/tests/paths";
import { initServices } from "~/infrastructure/bootstrap";
import { db } from "@solid-imager/backend/db";
import { MediaRepository } from "@solid-imager/backend/db/repositories";
import {
	type Media,
	type MediaSource,
	mediaGenerationInfo,
	medias,
	mediaSources,
	mediaTags,
	tags,
	viewHistory,
} from "@solid-imager/db/schema";
import { MediaService } from "@solid-imager/backend/services/media-service";

describe("getMediaDetails", () => {
	let mediaSource: MediaSource;
	let media: Media;
	let tempSourceDir: string;
	const testImageName = "test-image-with-metadata.png";

	beforeAll(initServices);

	beforeEach(async () => {
		// Create a temporary directory for the media source
		tempSourceDir = await fs.mkdtemp(path.join(FIXTURES_DIR, "test-source-"));
		await fs.copyFile(
			path.join(FIXTURES_DIR, testImageName),
			path.join(tempSourceDir, testImageName),
		);

		// Insert a media source
		[mediaSource] = await db
			.insert(mediaSources)
			.values({
				name: "Test Source",
				type: "local",
				connectionInfo: { path: tempSourceDir },
			})
			.returning();

		// Insert a media record
		[media] = await db
			.insert(medias)
			.values({
				mediaSourceId: mediaSource.id,
				filePath: testImageName,
				fileName: testImageName,
				mediaType: "image",
				width: 1,
				height: 1,
				fileSize: 1,
			})
			.returning();

		// Pre-insert generation info to avoid testing the extraction logic here
		await db.insert(mediaGenerationInfo).values({
			mediaId: media.id,
			prompt: JSON.stringify({ prompt: "test prompt" }),
		});
		const [tag] = await db
			.insert(tags)
			.values({ name: "positive prompt" })
			.returning();
		await db.insert(mediaTags).values({
			mediaId: media.id,
			tagId: tag.id,
			tagType: "positive",
		});
	});

	afterEach(async () => {
		await db.delete(mediaSources);
		await db.delete(medias);
		await db.delete(mediaGenerationInfo);
		await db.delete(tags);
		await db.delete(mediaTags);

		await fs.rm(tempSourceDir, { recursive: true, force: true });
	});

	it("should return full media details including tags and generation info", async () => {
		const details = await MediaService.getMediaDetails(
			mediaSource.id,
			media.id,
		);

		// Verify the details object is correct
		expect(details).toBeDefined();
		expect(details.id).toBe(media.id);

		// Verify generation info
		expect(details.generationInfo).not.toBeNull();
		if (!details.generationInfo?.prompt) {
			throw new Error("Prompt should be defined");
		}
		const parsedPrompt = JSON.parse(details.generationInfo.prompt);
		expect(parsedPrompt.prompt).toBe("test prompt");

		// Verify tags
		expect(details.tags).toBeDefined();
		expect(details.tags).toHaveLength(1);
		expect(details.tags[0].name).toBe("positive prompt");
		expect(details.tags[0].type).toBe("positive");
	});

	it("preserves large ComfyUI prompts when updating generation metadata", async () => {
		const prompt = JSON.stringify(
			Array.from({ length: 256 }, () => crypto.randomUUID()),
		);
		await MediaRepository.upsertGenerationInfo(media.id, prompt, null);

		const details = await MediaRepository.getDetails(media.id);
		expect(details?.generationInfo?.prompt).toBe(prompt);
		expect(details?.generationInfo?.metadata).toEqual({ prompt });
	});

	it("binds each media ID and reads through the supplied transaction", async () => {
		expect((await MediaRepository.getDetails(media.id))?.id).toBe(media.id);

		const rollback = new Error("Roll back the new media");
		const newMediaId = crypto.randomUUID();
		await expect(
			db.transaction(async (tx) => {
				await tx.insert(medias).values({
					id: newMediaId,
					mediaSourceId: mediaSource.id,
					filePath: "inside-transaction.png",
					fileName: "inside-transaction.png",
					mediaType: "image",
					width: 1,
					height: 1,
				});

				expect((await MediaRepository.getDetails(media.id, tx))?.id).toBe(
					media.id,
				);
				expect((await MediaRepository.getDetails(newMediaId, tx))?.id).toBe(
					newMediaId,
				);
				throw rollback;
			}),
		).rejects.toBe(rollback);
		await expect(MediaRepository.getDetails(newMediaId)).resolves.toBeNull();
	});

	it("records distinct visits once and keeps preferences independent from the view count", async () => {
		const update = (
			change: { viewId: string } | { rating?: number; favorite?: boolean },
		) => MediaRepository.updateActivity(mediaSource.id, media.id, change);
		const visit = { viewId: crypto.randomUUID() };
		const initial = await MediaRepository.getDetails(media.id);
		expect(initial?.activity).toEqual({
			rating: 0,
			favorite: false,
			viewCount: 0,
			lastViewedAt: null,
		});
		const unviewed = await MediaRepository.search(mediaSource.id, {
			order: "desc",
			offset: 0,
			condition: {
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "viewCount",
						operator: "equals",
						value: 0,
					},
					{
						type: "criterion",
						target: "favorite",
						operator: "equals",
						value: false,
					},
				],
			},
		});
		expect(unviewed.media.map((item) => item.id)).toEqual([media.id]);
		await expect(
			MediaRepository.updateActivity(crypto.randomUUID(), media.id, visit),
		).rejects.toThrow("not found");
		expect(await db.select().from(viewHistory)).toHaveLength(0);
		await Promise.all([
			update(visit),
			update(visit),
			update({ viewId: crypto.randomUUID() }),
			update({ rating: 5 }),
			update({ favorite: true }),
		]);
		const history = await db.select().from(viewHistory);
		expect(history).toHaveLength(2);
		const visitTimes = history.map(({ viewedAt }) => {
			if (!viewedAt) throw new Error("Expected a timestamp for every visit");
			return viewedAt.getTime();
		});
		expect((await MediaRepository.getDetails(media.id))?.activity).toEqual({
			rating: 5,
			favorite: true,
			viewCount: 2,
			lastViewedAt: new Date(Math.max(...visitTimes)),
		});
		expect(await update({ rating: 0, favorite: false })).toMatchObject({
			rating: 0,
			favorite: false,
			viewCount: 2,
		});
	});
});
