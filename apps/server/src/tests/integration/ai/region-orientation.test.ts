import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "@orpc/server";
import { medias, mediaSources } from "@solid-imager/db/schema";
import sharp from "sharp";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { initServices } from "~/infrastructure/bootstrap";
import { aiRouter } from "@solid-imager/backend/api/routers/ai-router";
import { db } from "@solid-imager/backend/db";
vi.mock("@solid-imager/backend/ai/native-inference-process", () => ({
	nativeInferenceProcess: {
		async call(method: string, path: string) {
			expect(method).toBe("detectPerson");
			// A detector that ignores EXIF must still see the upright pixels.
			expect(await sharp(path).metadata()).toMatchObject({
				width: 40,
				height: 80,
			});
			return [
				{ label: "person", score: 1, bbox: { x1: 0, y1: 0, x2: 40, y2: 40 } },
			];
		},
	},
}));

const mediaSourceId = crypto.randomUUID();
let root: string;
beforeAll(async () => {
	initServices();
	root = await mkdtemp(join(tmpdir(), "region-orientation-"));
	await db.insert(mediaSources).values({
		id: mediaSourceId,
		name: "orientation",
		type: "local",
		connectionInfo: { path: root },
	});
});
afterAll(async () => {
	if (root) await rm(root, { recursive: true, force: true });
});

// The left half is red in raw pixels, the right half blue.
it.each([6, 8] as const)(
	"uses display coordinates for manual and detected EXIF %i crops",
	async (orientation) => {
		const mediaId = crypto.randomUUID();
		const fileName = mediaId + ".jpg";
		const image = join(root, fileName);
		await sharp({
			create: { width: 80, height: 40, channels: 3, background: "blue" },
		})
			.composite([
				{
					input: {
						create: { width: 40, height: 40, channels: 3, background: "red" },
					},
					left: 0,
					top: 0,
				},
			])
			.withMetadata({ orientation })
			.jpeg()
			.toFile(image);
		await db.insert(medias).values({
			id: mediaId,
			mediaSourceId,
			filePath: fileName,
			fileName,
			mediaType: "image",
			width: 80,
			height: 40,
		});
		const [manual] = await call(aiRouter.changeRegion, {
			mediaId,
			action: "add",
			reason: "test",
			box: { x: 0, y: 0, width: 1, height: 0.5 },
		});
		const rendered = await call(aiRouter.renderRegion, {
			...manual,
			transparent: false,
		});
		const local = await call(aiRouter.detectAndCropCharacters, { mediaId });
		const uploaded = await call(aiRouter.detectAndCropCharacters, {
			file: new File([await Bun.file(image).arrayBuffer()], fileName),
		});
		for (const crop of [
			rendered,
			local.detections[0],
			uploaded.detections[0],
		]) {
			expect([crop.width, crop.height]).toEqual([40, 40]);
			const { channels } = await sharp(
				Buffer.from(crop.imageBase64, "base64"),
			).stats();
			expect(channels[orientation === 6 ? 0 : 2].mean).toBeGreaterThan(235);
		}
		const saved = (await call(aiRouter.listRegions, { mediaId })).find(
			(row) => row.id === local.detections[0].regionId,
		);
		expect(saved?.box).toEqual(manual.box);
	},
);

it("retains one pixel when normalized edges straddle rounding boundaries", async () => {
	const mediaId = crypto.randomUUID();
	const fileName = mediaId + ".png";
	await sharp({
		create: { width: 5, height: 5, channels: 3, background: "red" },
	})
		.png()
		.toFile(join(root, fileName));
	await db.insert(medias).values({
		id: mediaId,
		mediaSourceId,
		fileName,
		filePath: fileName,
		mediaType: "image",
		width: 5,
		height: 5,
	});
	const [region] = await call(aiRouter.changeRegion, {
		mediaId,
		action: "add",
		reason: "minimum",
		box: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
	});
	expect(
		await call(aiRouter.renderRegion, { ...region, transparent: false }),
	).toMatchObject({ width: 1, height: 1 });
});
