import { mediaRouter } from "@solid-imager/backend/api/routers/media-router";
import { tagsRouter } from "@solid-imager/backend/api/routers/tags-router";
import {
	ips,
	projects,
	tags,
	mediaIps,
	mediaProjects,
	mediaTags,
} from "@solid-imager/db/schema";
import { call } from "@orpc/server";
import { charactersRouter } from "@solid-imager/backend/api/routers/characters-router";
import { db } from "@solid-imager/backend/db";
import {
	characters,
	mediaCharacters,
	mediaRegions,
	medias,
	mediaSources,
	regionLinks,
} from "@solid-imager/db/schema";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

it("ranks current character crops, honors valid overrides and ignores unrelated, deleted and stale images", async () => {
	const [source] = await db
		.insert(mediaSources)
		.values({ name: "Portraits", type: "local", connectionInfo: {} })
		.returning();
	const [one, two] = await db
		.insert(characters)
		.values([{ name: "Portrait A" }, { name: "Portrait B" }])
		.returning();
	const modifiedAt = new Date("2026-02-12");
	const [old, recent, removed] = await db
		.insert(medias)
		.values(
			["old", "recent", "deleted"].map((fileName, index) => ({
				fileName,
				filePath: fileName,
				mediaSourceId: source.id,
				width: 640,
				height: 480,
				mediaType: "image" as const,
				modifiedAt,
				indexedAt: new Date(modifiedAt.getTime() + index * 1000),
				status:
					fileName === "deleted" ? ("deleted" as const) : ("active" as const),
			})),
		)
		.returning();
	await db.insert(mediaCharacters).values([
		...[old, recent, removed].map((media) => ({
			mediaId: media.id,
			characterId: one.id,
		})),
		{ mediaId: recent.id, characterId: two.id },
	]);
	const box = { x: 0.25, y: 0, width: 0.5, height: 0.5 };
	const [region] = await db
		.insert(mediaRegions)
		.values({
			...box,
			mediaId: old.id,
			state: "registered",
			kind: "person",
			sourceModifiedAt: modifiedAt,
		})
		.returning();
	await db
		.insert(regionLinks)
		.values({ regionId: region.id, characterId: one.id });
	const portraits = charactersRouter.portraits;
	const batch = await call(portraits, {
		targets: [
			{ id: one.id, preferredMediaId: removed.id },
			{ id: two.id, preferredMediaId: old.id },
		],
	});
	expect(batch).toHaveLength(2);
	expect(batch.find((row) => row.characterId === one.id)).toMatchObject({
		mediaId: old.id,
		crop: { ...box, sourceWidth: 640, sourceHeight: 480 },
	});
	expect(batch.find((row) => row.characterId === two.id)).toMatchObject({
		mediaId: recent.id,
		crop: null,
	});
	expect(
		await call(portraits, {
			targets: [{ id: one.id, preferredMediaId: recent.id }],
		}),
	).toMatchObject([{ mediaId: recent.id }]);
	expect(
		await call(portraits, { targets: [{ id: one.id }], offset: 1 }),
	).toMatchObject([{ mediaId: recent.id }]);
	await db
		.update(medias)
		.set({ modifiedAt: new Date("2026-02-13") })
		.where(eq(medias.id, old.id));
	expect(await call(portraits, { targets: [{ id: one.id }] })).toMatchObject([
		{ mediaId: recent.id },
	]);
});

it("limits covers to the requested collection and positive library tags", async () => {
	const [source] = await db
		.insert(mediaSources)
		.values({ name: "Covers", type: "local", connectionInfo: {} })
		.returning();
	const [ip] = await db.insert(ips).values({ name: "Cover IP" }).returning();
	const [project] = await db
		.insert(projects)
		.values({ name: "Cover project" })
		.returning();
	const [tag] = await db.insert(tags).values({ name: "Cover tag" }).returning();
	const [a, b] = await db
		.insert(medias)
		.values(
			["a", "b"].map((fileName) => ({
				mediaSourceId: source.id,
				fileName,
				filePath: fileName,
				width: 320,
				height: 240,
				mediaType: "image" as const,
			})),
		)
		.returning();
	await db.insert(mediaIps).values({ mediaId: a.id, ipId: ip.id });
	await db
		.insert(mediaProjects)
		.values({ mediaId: b.id, projectId: project.id });
	await db.insert(mediaTags).values([
		{ mediaId: a.id, tagId: tag.id, tagType: "negative" },
		{ mediaId: b.id, tagId: tag.id, tagType: "positive" },
	]);
	for (const [kind, item, expected] of [
		["ips", ip, a],
		["projects", project, b],
		["tags", tag, b],
	] as const) {
		const rows = await call(mediaRouter.entityCovers, {
			kind,
			targets: [
				{ id: item.id, preferredMediaId: a.id },
				{ id: crypto.randomUUID() },
			],
		});
		expect(rows).toMatchObject([
			{ entityId: item.id, mediaId: expected.id, crop: null },
		]);
	}
	const library = await call(tagsRouter.managementList, undefined);
	expect(library.find((item) => item.id === tag.id)?.mediaCount).toEqual(1);
	await expect(
		call(mediaRouter.entityCovers, {
			kind: "tags",
			targets: [{ id: tag.id }, { id: tag.id }],
			offset: 0,
		}),
	).rejects.toThrow();
});
