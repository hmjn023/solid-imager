import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
	characterIps,
	characters,
	ips,
	mediaCharacters,
	mediaIps,
	mediaSources,
	mediaTags,
	medias,
	tags,
} from "../schema";
import { createTestDatabase } from "../tests/test-database";
import { createCharacterRepository } from "./character-repository";
import { createIpRepository } from "./ip-repository";
import { createTagRepository } from "./tag-repository";

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let ipRepo: ReturnType<typeof createIpRepository>;
let charRepo: ReturnType<typeof createCharacterRepository>;
let tagRepo: ReturnType<typeof createTagRepository>;
let sourceId: string;
let mediaA: string;
let mediaB: string;

beforeAll(async () => {
	testDb = await createTestDatabase();
	const getExecutor = (tx?: unknown) =>
		(tx as typeof testDb.database | undefined) ?? testDb.database;
	ipRepo = createIpRepository(getExecutor);
	charRepo = createCharacterRepository(getExecutor);
	tagRepo = createTagRepository(getExecutor);
});

afterAll(async () => {
	await testDb.client.close();
});

beforeEach(async () => {
	await testDb.database.delete(mediaTags);
	await testDb.database.delete(mediaCharacters);
	await testDb.database.delete(mediaIps);
	await testDb.database.delete(characterIps);
	await testDb.database.delete(tags);
	await testDb.database.delete(characters);
	await testDb.database.delete(ips);
	await testDb.database.delete(medias);
	await testDb.database.delete(mediaSources);

	const [source] = await testDb.database
		.insert(mediaSources)
		.values({ name: "Test Source", type: "local", connectionInfo: {} })
		.returning();
	sourceId = source.id;

	const insertedMedias = await testDb.database
		.insert(medias)
		.values([
			{
				mediaSourceId: sourceId,
				filePath: "a.png",
				fileName: "a.png",
				mediaType: "image",
				width: 100,
				height: 100,
			},
			{
				mediaSourceId: sourceId,
				filePath: "b.png",
				fileName: "b.png",
				mediaType: "image",
				width: 100,
				height: 100,
			},
		])
		.returning();
	mediaA = insertedMedias[0].id;
	mediaB = insertedMedias[1].id;
});

async function getMediaTagRow(mediaId: string, tagId: string) {
	const [row] = await testDb.database
		.select()
		.from(mediaTags)
		.where(and(eq(mediaTags.mediaId, mediaId), eq(mediaTags.tagId, tagId)));
	return row;
}

async function getMediaIpRow(mediaId: string, ipId: string) {
	const [row] = await testDb.database
		.select()
		.from(mediaIps)
		.where(and(eq(mediaIps.mediaId, mediaId), eq(mediaIps.ipId, ipId)));
	return row;
}

async function getMediaCharRow(mediaId: string, characterId: string) {
	const [row] = await testDb.database
		.select()
		.from(mediaCharacters)
		.where(
			and(
				eq(mediaCharacters.mediaId, mediaId),
				eq(mediaCharacters.characterId, characterId),
			),
		);
	return row;
}

describe("repository provenance precedence", () => {
	it("keeps master tags.source distinct from per-media media_tags.source across Danbooru and Pixiv", async () => {
		await tagRepo.addTagsToMedia(
			mediaA,
			[
				{
					name: "blue_sky",
					type: "positive",
					confidence: 0.7,
					source: "danbooru",
				},
			],
			"manual",
		);
		await tagRepo.addTagsToMedia(
			mediaB,
			[
				{
					name: "blue_sky",
					type: "positive",
					confidence: 0.9,
					source: "pixiv",
				},
			],
			"manual",
		);

		const [masterTag] = await testDb.database
			.select()
			.from(tags)
			.where(eq(tags.name, "blue_sky"));
		expect(masterTag.source).toBe("danbooru");

		const tagsA = await tagRepo.findByMediaId(mediaA);
		const tagsB = await tagRepo.findByMediaId(mediaB);
		expect(tagsA).toEqual([
			expect.objectContaining({
				name: "blue_sky",
				source: "danbooru",
				confidence: expect.closeTo(0.7, 5),
			}),
		]);
		expect(tagsB).toEqual([
			expect.objectContaining({
				name: "blue_sky",
				source: "pixiv",
				confidence: expect.closeTo(0.9, 5),
			}),
		]);
	});

	it("applies rank precedence on media_tags including legacy user_provided and mixed batches", async () => {
		// Start with AI
		await tagRepo.addTagsToMedia(
			mediaA,
			[{ name: "smile", type: "positive", confidence: 0.4 }],
			"AI",
		);
		const [tagRow] = await testDb.database
			.select()
			.from(tags)
			.where(eq(tags.name, "smile"));

		// Danbooru overrides AI
		await tagRepo.addTagsToMedia(
			mediaA,
			[
				{
					name: "smile",
					type: "positive",
					confidence: 0.8,
					source: "danbooru",
				},
			],
			"manual",
		);
		expect(await getMediaTagRow(mediaA, tagRow.id)).toMatchObject({
			source: "danbooru",
			confidence: expect.closeTo(0.8, 5),
		});

		// AI does NOT override Danbooru
		await tagRepo.addTagsToMedia(
			mediaA,
			[{ name: "smile", type: "positive", confidence: 0.99 }],
			"AI",
		);
		expect(await getMediaTagRow(mediaA, tagRow.id)).toMatchObject({
			source: "danbooru",
			confidence: expect.closeTo(0.8, 5),
		});

		// Equal rank (pixiv -> danbooru) updates source and confidence
		await tagRepo.addTagsToMedia(
			mediaA,
			[{ name: "smile", type: "positive", confidence: 0.6, source: "pixiv" }],
			"manual",
		);
		expect(await getMediaTagRow(mediaA, tagRow.id)).toMatchObject({
			source: "pixiv",
			confidence: expect.closeTo(0.6, 5),
		});

		// Manual overrides pixiv (updating source and confidence)
		await tagRepo.addTagsToMedia(
			mediaA,
			[{ name: "smile", type: "positive", confidence: 1, source: "manual" }],
			"manual",
		);
		expect(await getMediaTagRow(mediaA, tagRow.id)).toMatchObject({
			source: "manual",
			confidence: 1,
		});

		// Re-import (danbooru) and custom external source do NOT override manual
		await tagRepo.addTagsToMedia(
			mediaA,
			[
				{
					name: "smile",
					type: "positive",
					confidence: 0.2,
					source: "danbooru",
				},
			],
			"manual",
		);
		await tagRepo.addTagsToMedia(
			mediaA,
			[
				{
					name: "smile",
					type: "positive",
					confidence: 0.2,
					source: "custom_external",
				},
			],
			"manual",
		);
		expect(await getMediaTagRow(mediaA, tagRow.id)).toMatchObject({
			source: "manual",
			confidence: 1,
		});

		// Legacy user_provided row in DB is protected from Danbooru/AI and upgraded by manual
		await testDb.database.insert(mediaTags).values({
			mediaId: mediaB,
			tagId: tagRow.id,
			tagType: "positive",
			confidence: 0.5,
			source: "user_provided",
		});
		await tagRepo.addTagsToMedia(
			mediaB,
			[
				{
					name: "smile",
					type: "positive",
					confidence: 0.9,
					source: "danbooru",
				},
			],
			"manual",
		);
		expect(await getMediaTagRow(mediaB, tagRow.id)).toMatchObject({
			source: "user_provided",
			confidence: expect.closeTo(0.5, 5),
		});
		await tagRepo.addTagsToMedia(
			mediaB,
			[
				{
					name: "smile",
					type: "positive",
					confidence: 1,
					source: "user_provided",
				},
			],
			"user_provided",
		);
		expect(await getMediaTagRow(mediaB, tagRow.id)).toMatchObject({
			source: "manual",
			confidence: 1,
		});
	});

	it("deduplicates duplicate tags in a single batch keeping highest rank", async () => {
		await tagRepo.addTagsToMedia(
			mediaA,
			[
				{ name: "hat", type: "positive", confidence: 0.3, source: "AI" },
				{ name: "hat", type: "positive", confidence: 1, source: "manual" },
				{ name: "hat", type: "positive", confidence: 0.7, source: "danbooru" },
			],
			"AI",
		);
		const [hatTag] = await testDb.database
			.select()
			.from(tags)
			.where(eq(tags.name, "hat"));
		expect(hatTag.source).toBe("manual");
		expect(await getMediaTagRow(mediaA, hatTag.id)).toMatchObject({
			source: "manual",
			confidence: 1,
		});
	});

	it("applies rank precedence on media_ips including character_link never overwriting direct links", async () => {
		const [ip] = await ipRepo.findOrCreateBulk(["series_x"], "danbooru");
		await ipRepo.findOrCreateBulk(["series_x"], "pixiv");
		expect((await ipRepo.findByName("series_x"))?.source).toBe("danbooru");

		// character_link -> AI -> danbooru -> manual
		await ipRepo.addMedia(mediaA, ip.id, undefined, "character_link");
		expect(await getMediaIpRow(mediaA, ip.id)).toMatchObject({
			source: "character_link",
			confidence: null,
		});

		await ipRepo.addMedia(mediaA, ip.id, 0.5, "AI");
		expect(await getMediaIpRow(mediaA, ip.id)).toMatchObject({
			source: "AI",
			confidence: expect.closeTo(0.5, 5),
		});

		// character_link does NOT overwrite AI
		await ipRepo.addMedia(mediaA, ip.id, 0.9, "character_link");
		expect(await getMediaIpRow(mediaA, ip.id)).toMatchObject({
			source: "AI",
			confidence: expect.closeTo(0.5, 5),
		});

		await ipRepo.addMediaBulk(mediaA, [
			{ id: ip.id, confidence: 0.8, source: "danbooru" },
		]);
		expect(await getMediaIpRow(mediaA, ip.id)).toMatchObject({
			source: "danbooru",
			confidence: expect.closeTo(0.8, 5),
		});

		// AI and character_link do NOT overwrite danbooru
		await ipRepo.addMedia(mediaA, ip.id, 0.99, "AI");
		await ipRepo.addMedia(mediaA, ip.id, 0.99, "character_link");
		expect(await getMediaIpRow(mediaA, ip.id)).toMatchObject({
			source: "danbooru",
			confidence: expect.closeTo(0.8, 5),
		});

		// manual overrides danbooru and is preserved on re-import
		await ipRepo.addMedia(mediaA, ip.id, 1, "manual");
		expect(await getMediaIpRow(mediaA, ip.id)).toMatchObject({
			source: "manual",
			confidence: 1,
		});
		await ipRepo.addMediaBulk(mediaA, [
			{ id: ip.id, confidence: 0.2, source: "danbooru" },
		]);
		expect(await getMediaIpRow(mediaA, ip.id)).toMatchObject({
			source: "manual",
			confidence: 1,
		});

		// Different media gets its own link source while master stays danbooru
		await ipRepo.addMediaBulk(mediaB, [
			{ id: ip.id, confidence: 0.6, source: "pixiv" },
		]);
		expect(await getMediaIpRow(mediaB, ip.id)).toMatchObject({
			source: "pixiv",
			confidence: expect.closeTo(0.6, 5),
		});
		expect((await ipRepo.findByName("series_x"))?.source).toBe("danbooru");
	});

	it("applies rank precedence on media_characters with per-item sources", async () => {
		const [char] = await charRepo.findOrCreateBulk(
			[{ name: "hero" }],
			"danbooru",
		);
		await charRepo.findOrCreateBulk([{ name: "hero" }], "pixiv");
		const [heroRow] = await testDb.database
			.select()
			.from(characters)
			.where(eq(characters.name, "hero"));
		expect(heroRow.source).toBe("danbooru");

		await charRepo.addToMediaBulk(mediaA, [
			{ id: char.id, confidence: 0.4, source: "AI" },
		]);
		await charRepo.addToMediaBulk(mediaA, [
			{ id: char.id, confidence: 0.75, source: "danbooru" },
		]);
		expect(await getMediaCharRow(mediaA, char.id)).toMatchObject({
			source: "danbooru",
			confidence: expect.closeTo(0.75, 5),
		});

		// AI does NOT overwrite danbooru
		await charRepo.addToMedia(mediaA, char.id, 0.99, "AI");
		expect(await getMediaCharRow(mediaA, char.id)).toMatchObject({
			source: "danbooru",
			confidence: expect.closeTo(0.75, 5),
		});

		// manual overrides danbooru and blocks re-import
		await charRepo.addToMedia(mediaA, char.id, 1, "manual");
		await charRepo.addToMediaBulk(mediaA, [
			{ id: char.id, confidence: 0.1, source: "danbooru" },
		]);
		expect(await getMediaCharRow(mediaA, char.id)).toMatchObject({
			source: "manual",
			confidence: 1,
		});

		// Different media preserves pixiv independently
		await charRepo.addToMediaBulk(mediaB, [
			{ id: char.id, confidence: 0.9, source: "pixiv" },
		]);
		expect(await getMediaCharRow(mediaB, char.id)).toMatchObject({
			source: "pixiv",
			confidence: expect.closeTo(0.9, 5),
		});
	});

	it("returns newly inserted characterIps from findOrCreateBulk and merges updateIpsBulk without clobbering manual rows", async () => {
		const [ip1, ip2, ip3] = await ipRepo.findOrCreateBulk(
			["ip_1", "ip_2", "ip_3"],
			"manual",
		);

		const created = await charRepo.findOrCreateBulk(
			[{ name: "  alice  ", ipIds: [ip1.id], source: "manual" }],
			"AI",
		);
		expect(created).toHaveLength(1);
		expect(created[0].name).toBe("alice");
		const [aliceRow] = await testDb.database
			.select()
			.from(characters)
			.where(eq(characters.id, created[0].id));
		expect(aliceRow.source).toBe("manual");
		expect(created[0].ips).toEqual([
			expect.objectContaining({ id: ip1.id, name: "ip_1" }),
		]);

		// AI updateIpsBulk adds ip2 but preserves ip1 as manual (no delete+replace)
		await charRepo.updateIpsBulk(
			[{ id: created[0].id, ipIds: [ip1.id, ip2.id] }],
			"AI",
		);
		// Danbooru updateIpsBulk upgrades ip2 from AI to danbooru, adds ip3, and still preserves ip1 as manual
		await charRepo.updateIpsBulk(
			[{ id: created[0].id, ipIds: [ip1.id, ip2.id, ip3.id] }],
			"danbooru",
		);
		// AI updateIpsBulk with subset does NOT delete ip3 or downgrade ip2/ip1
		await charRepo.updateIpsBulk(
			[{ id: created[0].id, ipIds: [ip2.id] }],
			"AI",
		);

		const links = await testDb.database
			.select()
			.from(characterIps)
			.where(eq(characterIps.characterId, created[0].id));
		const sourceByIp = new Map(links.map((l) => [l.ipId, l.source]));
		expect(sourceByIp.get(ip1.id)).toBe("manual");
		expect(sourceByIp.get(ip2.id)).toBe("danbooru");
		expect(sourceByIp.get(ip3.id)).toBe("danbooru");
	});
});
