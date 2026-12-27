import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ResourceConflictError } from "@solid-imager/core/errors";
import { changeRegion, listRegions } from "@solid-imager/db";
import {
	medias,
	mediaSources,
	regionLinks,
	tags,
} from "@solid-imager/db/schema";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "@solid-imager/backend/db";
import { regionSource } from "@solid-imager/backend/services/region-source";

let root: string;
const mediaId = crypto.randomUUID();
const fileName = "region-tags-edit.png";

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "region-tags-edit-"));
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
			name: "region-tags-edit",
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

it("adds, removes, re-adds, and conflict-checks region tags in batch", async () => {
	const source = await regionSource(mediaId);
	const created = await changeRegion(db, source, {
		action: "add",
		mediaId,
		box: { x: 0, y: 0, width: 1, height: 1 },
		reason: "tag-edit-test",
	});
	const region = created.find((row) => row.manualReason === "tag-edit-test");
	if (!region) throw new Error("Expected created region");

	const [aiTag] = await db
		.insert(tags)
		.values({ name: "ai_region_tag" })
		.onConflictDoNothing({ target: tags.name })
		.returning();
	const aiTagRow =
		aiTag ??
		(await db
			.select()
			.from(tags)
			.where(eq(tags.name, "ai_region_tag"))
			.then((rows) => rows[0]));
	await db.insert(regionLinks).values({
		regionId: region.id,
		tagId: aiTagRow.id,
		origin: "ai",
		confidence: 0.91,
	});

	const [beforeEdit] = await listRegions(db, source);
	const afterAdd = await changeRegion(db, source, {
		action: "tags",
		mediaId,
		id: beforeEdit.id,
		revision: beforeEdit.revision,
		expected: [{ id: aiTagRow.id, name: aiTagRow.name }],
		entries: [
			{ name: aiTagRow.name, fromDictionary: false },
			{ name: "manual_region_tag", fromDictionary: false },
		],
	});
	const updated = afterAdd.find((row) => row.id === beforeEdit.id);
	expect(updated?.links.filter((link) => link.kind === "tag")).toEqual(
		expect.arrayContaining([
			expect.objectContaining({
				name: "ai_region_tag",
				origin: "ai",
				confidence: 0.91,
			}),
			expect.objectContaining({
				name: "manual_region_tag",
				origin: "manual",
				confidence: null,
			}),
		]),
	);
	if (!updated) throw new Error("Expected updated region");

	await expect(
		changeRegion(db, source, {
			action: "tags",
			mediaId,
			id: updated.id,
			revision: updated.revision,
			expected: [],
			entries: [],
		}),
	).rejects.toThrow(ResourceConflictError);

	const currentTags = updated.links
		.filter((link) => link.kind === "tag")
		.map(({ id, name }) => ({ id, name }));
	const afterRemove = await changeRegion(db, source, {
		action: "tags",
		mediaId,
		id: updated.id,
		revision: updated.revision,
		expected: currentTags,
		entries: [{ name: "manual_region_tag", fromDictionary: false }],
	});
	const removed = afterRemove.find((row) => row.id === updated.id);
	expect(
		removed?.links
			.filter((link) => link.kind === "tag")
			.map((link) => link.name),
	).toEqual(["manual_region_tag"]);

	const [rejectedLink] = await db
		.select()
		.from(regionLinks)
		.where(
			and(
				eq(regionLinks.regionId, updated.id),
				eq(regionLinks.tagId, aiTagRow.id),
			),
		);
	expect(rejectedLink?.origin).toBe("rejected");
	if (!removed) throw new Error("Expected removed region");

	const afterReAdd = await changeRegion(db, source, {
		action: "tags",
		mediaId,
		id: removed.id,
		revision: removed.revision,
		expected: removed.links
			.filter((link) => link.kind === "tag")
			.map(({ id, name }) => ({ id, name })),
		entries: [
			{ name: "manual_region_tag", fromDictionary: false },
			{ name: "ai_region_tag", fromDictionary: false },
		],
	});
	const reAdded = afterReAdd.find((row) => row.id === removed.id);
	expect(
		reAdded?.links.find((link) => link.name === "ai_region_tag"),
	).toMatchObject({
		origin: "manual",
		confidence: null,
	});
});
