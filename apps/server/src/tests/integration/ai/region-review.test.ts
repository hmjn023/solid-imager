import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	changeRegion,
	recordDetections,
	approveRegions,
	listRegionReviews,
} from "@solid-imager/db";
import { medias, mediaSources, regionReviews } from "@solid-imager/db/schema";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "@solid-imager/backend/db";
import { regionSource } from "@solid-imager/backend/services/region-source";

let root: string;
const mediaId = crypto.randomUUID();
const fileName = "region-review.png";

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "region-review-"));
	const bytes = await sharp({
		create: {
			width: 8,
			height: 8,
			channels: 3,
			background: { r: 20, g: 40, b: 60 },
		},
	})
		.png()
		.toBuffer();
	await writeFile(join(root, fileName), bytes);
	const [source] = await db
		.insert(mediaSources)
		.values({
			name: "region-review",
			type: "local",
			connectionInfo: { path: root },
		})
		.returning();
	await db.insert(medias).values({
		id: mediaId,
		mediaSourceId: source.id,
		filePath: fileName,
		fileName,
		mediaType: "image",
		width: 8,
		height: 8,
	});
});

afterAll(async () => {
	if (root) await rm(root, { recursive: true, force: true });
});

it("checks revisions, records empty runs, and reopens changed images", async () => {
	const source = await regionSource(mediaId);
	const find = async (status: "pending" | "ready" | "reviewed") =>
		(await listRegionReviews(db, { status })).items.find(
			(item) => item.mediaId === mediaId,
		);
	expect(await find("pending")).toBeDefined();
	await recordDetections(db, source, [], "test", "1");
	expect((await find("ready"))?.boxes).toEqual([]);
	const approval = { mediaId, sourceRevision: source.revision, candidates: [] };
	await approveRegions(db, source, approval);
	expect(await find("reviewed")).toBeDefined();
	const [id] = await recordDetections(
		db,
		source,
		[{ label: "person", score: 0.9, bbox: { x1: 1, y1: 1, x2: 7, y2: 7 } }],
		"test",
		"1",
	);
	await expect(approveRegions(db, source, approval)).rejects.toThrow(
		"Candidates changed",
	);
	expect((await find("ready"))?.boxes[0].state).toBe("candidate");
	await approveRegions(db, source, {
		...approval,
		candidates: [{ id, revision: 1 }],
	});
	expect((await find("reviewed"))?.boxes[0].state).toBe("registered");
	await db
		.update(medias)
		.set({ modifiedAt: new Date(0) })
		.where(eq(medias.id, mediaId));
	expect((await find("pending"))?.boxes).toEqual([]);
});

it("shows saved manual boxes before detection without marking the image detected", async () => {
	const id = crypto.randomUUID();
	const [original] = await db
		.select()
		.from(medias)
		.where(eq(medias.id, mediaId));
	const name = "manual.png";
	await writeFile(
		join(root, name),
		await sharp(join(root, fileName)).png().toBuffer(),
	);
	await db.insert(medias).values({
		id,
		mediaSourceId: original.mediaSourceId,
		fileName: name,
		filePath: name,
		mediaType: "image",
		width: 8,
		height: 8,
	});
	const source = await regionSource(id);
	const box = { x: 0, y: 0, width: 0.5, height: 0.5 };
	const [created] = await changeRegion(db, source, {
		action: "add",
		mediaId: id,
		box,
		reason: "manual",
	});
	const edited = { ...box, x: 0.25 };
	await changeRegion(db, source, {
		action: "edit",
		mediaId: id,
		id: created.id,
		revision: created.revision,
		box: edited,
		reason: "manual",
	});
	const pending = (
		await listRegionReviews(db, { status: "pending" })
	).items.find((item) => item.mediaId === id);
	expect(pending).toMatchObject({
		sourceRevision: null,
		boxes: [{ ...edited, state: "registered", id: created.id }],
	});
});

it("locates bookmarked images and clamps the last page after a review", async () => {
	const [original] = await db
		.select()
		.from(medias)
		.where(eq(medias.id, mediaId));
	const ids = Array.from({ length: 25 }, () => crypto.randomUUID()).sort();
	const modifiedAt = new Date(1700000000000);
	await db.insert(medias).values(
		ids.map((id) => ({
			id,
			mediaSourceId: original.mediaSourceId,
			filePath: id,
			fileName: id,
			mediaType: "image" as const,
			width: 8,
			height: 8,
			modifiedAt,
		})),
	);
	await db.insert(regionReviews).values(
		ids.map((id) => ({
			mediaId: id,
			sourceModifiedAt: modifiedAt,
			sourceRevision: "v1",
		})),
	);
	const last = await listRegionReviews(db, { status: "ready", image: ids[24] });
	expect(last).toMatchObject({
		page: 2,
		counts: { ready: 25 },
		items: [{ mediaId: ids[24] }],
	});
	await db
		.update(regionReviews)
		.set({ reviewed: true })
		.where(eq(regionReviews.mediaId, ids[0]));
	const current = await listRegionReviews(db, { status: "ready", page: 2 });
	expect(current.page).toBe(1);
	expect(current.counts.ready).toBe(24);
	expect(current.counts.reviewed).toBe(last.counts.reviewed + 1);
	expect(current.items.at(-1)?.mediaId).toBe(ids[24]);
	expect(
		(await listRegionReviews(db, { status: "ready", image: ids[24] })).page,
	).toBe(1);
});
