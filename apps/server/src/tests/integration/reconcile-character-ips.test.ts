import type { DanbooruPost } from "@solid-imager/core/danbooru";
import { db } from "@solid-imager/backend/db";
import {
	extractDanbooruPostId,
	LEGACY_CHARACTER_LINK_SOURCE,
	reconcileCharacterIps,
} from "@solid-imager/backend/services/reconcile-character-ips";
import {
	characterIpReconciliationPosts,
	characterIps,
	characters,
	ips,
	mediaIps,
	mediaSources,
	medias,
	mediaUrls,
	tagDictionaryCharacterIps,
} from "@solid-imager/db/schema";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SOURCE_ID = "99999999-9999-4999-8999-000000000001";

function makeDanbooruPost(id: number, copyrights: string[]): DanbooruPost {
	return {
		id,
		previewUrl: null,
		sampleUrl: null,
		fileUrl: null,
		fileExt: "png",
		width: 100,
		height: 100,
		fileSize: 1024,
		rating: "g",
		score: 10,
		createdAt: "2026-01-01T00:00:00.000Z",
		source: "",
		tags: {
			general: [],
			artist: [],
			copyright: copyrights,
			character: [],
			meta: [],
		},
	};
}

async function clearTables() {
	await db.delete(mediaUrls);
	await db.delete(mediaIps);
	await db.delete(characterIps);
	await db.delete(characters);
	await db.delete(ips);
	await db.delete(medias);
	await db.delete(mediaSources);
	await db.delete(tagDictionaryCharacterIps);
}

async function seedSourceAndMedia(fileNames: string[]) {
	await db.insert(mediaSources).values({
		id: SOURCE_ID,
		name: "Reconcile Test Source",
		type: "local",
		connectionInfo: { path: "/tmp/reconcile-test" },
	});
	const inserted = await db
		.insert(medias)
		.values(
			fileNames.map((fileName) => ({
				mediaSourceId: SOURCE_ID,
				filePath: fileName,
				fileName,
				mediaType: "image" as const,
				width: 100,
				height: 100,
			})),
		)
		.returning();
	return inserted;
}

describe("extractDanbooruPostId", () => {
	it("extracts post IDs strictly from canonical HTTPS Danbooru post URLs", () => {
		expect(
			extractDanbooruPostId("https://danbooru.donmai.us/posts/123456"),
		).toBe(123456);
		expect(
			extractDanbooruPostId("https://danbooru.donmai.us/posts/789?q=tag#top"),
		).toBe(789);
		expect(extractDanbooruPostId("https://danbooru.donmai.us/posts/42/")).toBe(
			42,
		);
		expect(extractDanbooruPostId("http://danbooru.donmai.us/posts/123")).toBe(
			null,
		);
		expect(extractDanbooruPostId("https://safebooru.donmai.us/posts/123")).toBe(
			null,
		);
		expect(extractDanbooruPostId("https://danbooru.donmai.us/posts/0")).toBe(
			null,
		);
		expect(
			extractDanbooruPostId("https://danbooru.donmai.us/artists/123"),
		).toBe(null);
		expect(extractDanbooruPostId("not-a-url")).toBe(null);
	});
});

describe("reconcileCharacterIps", () => {
	beforeEach(async () => {
		await clearTables();
	});

	afterEach(async () => {
		await clearTables();
	});

	it("refuses to modify character_ips when tag_dictionary_character_ips is empty", async () => {
		const [char] = await db
			.insert(characters)
			.values({ name: "heroine", source: "danbooru" })
			.returning();
		const [ip] = await db
			.insert(ips)
			.values({ name: "polluted_ip", source: "danbooru" })
			.returning();
		await db
			.insert(characterIps)
			.values({ characterId: char.id, ipId: ip.id, source: "danbooru" });

		await expect(reconcileCharacterIps(db, { apply: true })).rejects.toThrow(
			/tag_dictionary_character_ips is empty.*--skip-character-ips/,
		);

		const remaining = await db.select().from(characterIps);
		expect(remaining).toHaveLength(1);
	});

	it("allows legacy media_ips cleanup when dictionary is empty if --skip-character-ips is set", async () => {
		const [media] = await seedSourceAndMedia(["a.png"]);
		const [ip] = await db
			.insert(ips)
			.values({ name: "legacy_ip", source: "danbooru" })
			.returning();
		const [char] = await db
			.insert(characters)
			.values({ name: "heroine", source: "danbooru" })
			.returning();
		await db
			.insert(characterIps)
			.values({ characterId: char.id, ipId: ip.id, source: "danbooru" });
		await db.insert(mediaIps).values({
			mediaId: media.id,
			ipId: ip.id,
			source: LEGACY_CHARACTER_LINK_SOURCE,
		});

		const report = await reconcileCharacterIps(db, {
			apply: true,
			skipCharacterIps: true,
		});

		expect(report.mode).toBe("apply");
		expect(report.dictionaryCharacterCount).toBe(0);
		expect(report.charactersMatched).toBe(0);
		expect(report.characterLinkRowsTotal).toBe(1);
		expect(report.characterLinkRowsDeleted).toBe(1);
		expect(await db.select().from(mediaIps)).toEqual([]);
		expect(await db.select().from(characterIps)).toHaveLength(1);
	});

	it("repairs every character ID sharing a canonical dictionary name", async () => {
		await db.insert(tagDictionaryCharacterIps).values({
			characterName: "hakurei_reimu",
			ipName: "touhou",
		});
		const variants = await db
			.insert(characters)
			.values([
				{ name: "Hakurei Reimu", source: "manual" },
				{ name: "hakurei_reimu", source: "danbooru" },
			])
			.returning();
		const [wrong] = await db
			.insert(ips)
			.values({
				name: "polluted_ip",
				source: "danbooru",
			})
			.returning();
		await db.insert(characterIps).values(
			variants.map(({ id }) => ({
				characterId: id,
				ipId: wrong.id,
				source: "danbooru",
			})),
		);

		const report = await reconcileCharacterIps(db, { apply: true });
		expect(report).toMatchObject({
			charactersMatched: 2,
			characterIpsRemoved: 2,
			characterIpsAdded: 2,
		});
		const links = await db
			.select({ id: characterIps.characterId, name: ips.name })
			.from(characterIps)
			.innerJoin(ips, eq(ips.id, characterIps.ipId));
		expect(links).toHaveLength(2);
		for (const { id } of variants)
			expect(links).toContainEqual({ id, name: "touhou" });
	});

	it("performs zero DB mutations and zero Danbooru calls in dry-run mode", async () => {
		const [mediaWithPost, mediaWithoutPost] = await seedSourceAndMedia([
			"with-post.png",
			"no-post.png",
		]);
		await db.insert(mediaUrls).values([
			{
				mediaId: mediaWithPost.id,
				url: "https://danbooru.donmai.us/posts/1001",
			},
			{
				mediaId: mediaWithoutPost.id,
				url: "https://example.com/not-danbooru",
			},
		]);

		await db
			.insert(tagDictionaryCharacterIps)
			.values([{ characterName: "dict_char", ipName: "canonical_ip" }]);

		const [dictChar, ocChar] = await db
			.insert(characters)
			.values([
				{ name: "dict_char", source: "danbooru" },
				{ name: "oc_char", source: "manual" },
			])
			.returning();
		const [pollutedIp, ocIp, manualIp] = await db
			.insert(ips)
			.values([
				{ name: "polluted_ip", source: "danbooru" },
				{ name: "oc_ip", source: "manual" },
				{ name: "manual_ip", source: "manual" },
			])
			.returning();

		await db.insert(characterIps).values([
			{ characterId: dictChar.id, ipId: pollutedIp.id, source: "danbooru" },
			{ characterId: dictChar.id, ipId: manualIp.id, source: "manual" },
			{ characterId: ocChar.id, ipId: ocIp.id, source: "manual" },
		]);

		await db.insert(mediaIps).values([
			{
				mediaId: mediaWithPost.id,
				ipId: pollutedIp.id,
				source: LEGACY_CHARACTER_LINK_SOURCE,
			},
			{
				mediaId: mediaWithoutPost.id,
				ipId: pollutedIp.id,
				source: LEGACY_CHARACTER_LINK_SOURCE,
			},
		]);

		const getPost = vi.fn<() => Promise<DanbooruPost>>();
		const report = await reconcileCharacterIps(db, {
			apply: false,
			refetchDanbooru: true,
			getPost,
		});

		expect(getPost).not.toHaveBeenCalled();
		expect(report).toMatchObject({
			mode: "dry-run",
			dictionaryCharacterCount: 1,
			charactersMatched: 1,
			charactersUntouched: 1,
			characterIpsAdded: 1,
			characterIpsRemoved: 2,
			mediaWithCharacterLink: 2,
			characterLinkRowsTotal: 2,
			danbooruRefetchCandidates: 1,
			danbooruPostsFetched: 0,
			danbooruPostsFailed: 0,
			danbooruIpsRestored: 0,
			characterLinkRowsDeleted: 0,
			characterLinkRowsRetainedOnError: 0,
		});

		// Verify DB untouched.
		expect(await db.select().from(characterIps)).toHaveLength(3);
		expect(await db.select().from(mediaIps)).toHaveLength(2);
	});

	it("cleans polluted character_ips, leaves OCs untouched, honors --keep-manual-character-ips, and deletes legacy media_ips", async () => {
		const [media] = await seedSourceAndMedia(["img.png"]);
		await db
			.insert(tagDictionaryCharacterIps)
			.values([{ characterName: "dict_char", ipName: "canonical_ip" }]);

		const [dictChar, ocChar] = await db
			.insert(characters)
			.values([
				{ name: "dict_char", source: "danbooru" },
				{ name: "oc_char", source: "manual" },
			])
			.returning();
		const [pollutedIp, manualPollutedIp, ocIp, directDanbooruIp, directAiIp] =
			await db
				.insert(ips)
				.values([
					{ name: "polluted_ip", source: "danbooru" },
					{ name: "manual_polluted_ip", source: "manual" },
					{ name: "oc_ip", source: "manual" },
					{ name: "direct_danbooru_ip", source: "danbooru" },
					{ name: "direct_ai_ip", source: "AI" },
				])
				.returning();

		await db.insert(characterIps).values([
			{ characterId: dictChar.id, ipId: pollutedIp.id, source: "danbooru" },
			{
				characterId: dictChar.id,
				ipId: manualPollutedIp.id,
				source: "manual",
			},
			{ characterId: ocChar.id, ipId: ocIp.id, source: "manual" },
		]);

		await db.insert(mediaIps).values([
			{
				mediaId: media.id,
				ipId: pollutedIp.id,
				source: LEGACY_CHARACTER_LINK_SOURCE,
			},
			{
				mediaId: media.id,
				ipId: directDanbooruIp.id,
				source: "danbooru",
			},
			{
				mediaId: media.id,
				ipId: directAiIp.id,
				source: "AI",
			},
			{
				mediaId: media.id,
				ipId: ocIp.id,
				source: "manual",
			},
		]);

		// First run with keepManualCharacterIps = true preserves manual_polluted_ip.
		const keepReport = await reconcileCharacterIps(db, {
			apply: true,
			keepManualCharacterIps: true,
		});

		expect(keepReport).toMatchObject({
			mode: "apply",
			charactersMatched: 1,
			charactersUntouched: 1,
			characterIpsAdded: 1,
			characterIpsRemoved: 1,
			characterLinkRowsDeleted: 1,
		});

		const dictLinksAfterKeep = await db
			.select({ ipName: ips.name, source: characterIps.source })
			.from(characterIps)
			.innerJoin(ips, eq(ips.id, characterIps.ipId))
			.where(eq(characterIps.characterId, dictChar.id));
		expect(dictLinksAfterKeep).toHaveLength(2);
		expect(dictLinksAfterKeep).toEqual(
			expect.arrayContaining([
				{ ipName: "canonical_ip", source: "dictionary" },
				{ ipName: "manual_polluted_ip", source: "manual" },
			]),
		);

		// OC remains untouched.
		const ocLinks = await db
			.select({ ipName: ips.name, source: characterIps.source })
			.from(characterIps)
			.innerJoin(ips, eq(ips.id, characterIps.ipId))
			.where(eq(characterIps.characterId, ocChar.id));
		expect(ocLinks).toEqual([{ ipName: "oc_ip", source: "manual" }]);

		// Direct media_ips (danbooru, AI, manual) preserved; legacy character_link removed.
		const remainingMediaIps = await db
			.select({ ipName: ips.name, source: mediaIps.source })
			.from(mediaIps)
			.innerJoin(ips, eq(ips.id, mediaIps.ipId))
			.where(eq(mediaIps.mediaId, media.id));
		expect(remainingMediaIps).toHaveLength(3);
		expect(remainingMediaIps).toEqual(
			expect.arrayContaining([
				{ ipName: "direct_danbooru_ip", source: "danbooru" },
				{ ipName: "direct_ai_ip", source: "AI" },
				{ ipName: "oc_ip", source: "manual" },
			]),
		);

		// Second run WITHOUT keepManualCharacterIps replaces manual_polluted_ip too.
		const strictReport = await reconcileCharacterIps(db, {
			apply: true,
			keepManualCharacterIps: false,
		});
		expect(strictReport).toMatchObject({
			characterIpsAdded: 0,
			characterIpsRemoved: 1,
		});
		const dictLinksAfterStrict = await db
			.select({ ipName: ips.name, source: characterIps.source })
			.from(characterIps)
			.innerJoin(ips, eq(ips.id, characterIps.ipId))
			.where(eq(characterIps.characterId, dictChar.id));
		expect(dictLinksAfterStrict).toEqual([
			{ ipName: "canonical_ip", source: "dictionary" },
		]);
	});

	it("deduplicates Danbooru post IDs, restores canonical copyrights respecting manual precedence, and retains rows on fetch errors", async () => {
		const [sharedA, sharedB, failingMedia, localOnlyMedia] =
			await seedSourceAndMedia([
				"shared-a.png",
				"shared-b.png",
				"failing.png",
				"local-only.png",
			]);
		await db.insert(mediaUrls).values([
			{ mediaId: sharedA.id, url: "https://danbooru.donmai.us/posts/2001" },
			{ mediaId: sharedB.id, url: "https://danbooru.donmai.us/posts/2001" },
			{
				mediaId: failingMedia.id,
				url: "https://danbooru.donmai.us/posts/2002",
			},
		]);

		const [crossoverIp, canonicalIp, manualCanonicalIp] = await db
			.insert(ips)
			.values([
				{ name: "crossover_false_positive", source: "danbooru" },
				{ name: "real_series", source: "danbooru" },
				{ name: "manual_series", source: "manual" },
			])
			.returning();

		await db.insert(mediaIps).values([
			{
				mediaId: sharedA.id,
				ipId: crossoverIp.id,
				source: LEGACY_CHARACTER_LINK_SOURCE,
			},
			{
				mediaId: sharedA.id,
				ipId: manualCanonicalIp.id,
				source: "manual",
			},
			{
				mediaId: sharedB.id,
				ipId: crossoverIp.id,
				source: LEGACY_CHARACTER_LINK_SOURCE,
			},
			{
				mediaId: sharedB.id,
				ipId: canonicalIp.id,
				source: LEGACY_CHARACTER_LINK_SOURCE,
			},
			{
				mediaId: failingMedia.id,
				ipId: crossoverIp.id,
				source: LEGACY_CHARACTER_LINK_SOURCE,
			},
			{
				mediaId: localOnlyMedia.id,
				ipId: crossoverIp.id,
				source: LEGACY_CHARACTER_LINK_SOURCE,
			},
		]);

		const getPost = vi.fn(async (postId: number) => {
			if (postId === 2001) {
				return makeDanbooruPost(2001, ["real_series", "manual_series"]);
			}
			throw new Error("Danbooru 429 rate limit");
		});

		const report = await reconcileCharacterIps(db, {
			apply: true,
			skipCharacterIps: true,
			refetchDanbooru: true,
			getPost,
		});

		// Post 2001 fetched exactly once across sharedA and sharedB.
		expect(getPost).toHaveBeenCalledTimes(2);
		expect(getPost).toHaveBeenCalledWith(2001);
		expect(getPost).toHaveBeenCalledWith(2002);

		expect(report).toMatchObject({
			mode: "apply",
			mediaWithCharacterLink: 4,
			characterLinkRowsTotal: 5,
			danbooruRefetchCandidates: 2,
			danbooruPostsFetched: 1,
			danbooruPostsFailed: 1,
			// sharedA: real_series restored (manual_series kept as manual) -> 1
			// sharedB: real_series restored + manual_series inserted -> 2
			danbooruIpsRestored: 3,
			// sharedA (1) + sharedB (2) + localOnlyMedia (1) = 4
			characterLinkRowsDeleted: 4,
			// failingMedia (1) retained
			characterLinkRowsRetainedOnError: 1,
			failures: [
				{
					postId: 2002,
					mediaIds: [failingMedia.id],
					error: "Danbooru 429 rate limit",
				},
			],
		});

		const sharedAIps = await db
			.select({ ipName: ips.name, source: mediaIps.source })
			.from(mediaIps)
			.innerJoin(ips, eq(ips.id, mediaIps.ipId))
			.where(eq(mediaIps.mediaId, sharedA.id));
		expect(sharedAIps).toHaveLength(2);
		expect(sharedAIps).toEqual(
			expect.arrayContaining([
				{ ipName: "real_series", source: "danbooru" },
				{ ipName: "manual_series", source: "manual" },
			]),
		);

		const sharedBIps = await db
			.select({ ipName: ips.name, source: mediaIps.source })
			.from(mediaIps)
			.innerJoin(ips, eq(ips.id, mediaIps.ipId))
			.where(eq(mediaIps.mediaId, sharedB.id));
		expect(sharedBIps).toHaveLength(2);
		expect(sharedBIps).toEqual(
			expect.arrayContaining([
				{ ipName: "real_series", source: "danbooru" },
				{ ipName: "manual_series", source: "danbooru" },
			]),
		);

		// Failing media retains its legacy character_link row untouched.
		const failingIps = await db
			.select({ ipName: ips.name, source: mediaIps.source })
			.from(mediaIps)
			.innerJoin(ips, eq(ips.id, mediaIps.ipId))
			.where(eq(mediaIps.mediaId, failingMedia.id));
		expect(failingIps).toEqual([
			{
				ipName: "crossover_false_positive",
				source: LEGACY_CHARACTER_LINK_SOURCE,
			},
		]);

		// Media without a Danbooru URL has its legacy character_link row deleted.
		const localOnlyIps = await db
			.select()
			.from(mediaIps)
			.where(eq(mediaIps.mediaId, localOnlyMedia.id));
		expect(localOnlyIps).toEqual([]);
	});

	it("resumes a single media item across runs when its post count exceeds the limit", async () => {
		const [media] = await seedSourceAndMedia(["multi.png"]);
		await db.insert(mediaUrls).values(
			[101, 102].map((id) => ({
				mediaId: media.id,
				url: "https://danbooru.donmai.us/posts/" + id,
			})),
		);
		const [ip] = await db
			.insert(ips)
			.values({ name: "old", source: "danbooru" })
			.returning();
		await db.insert(mediaIps).values({
			mediaId: media.id,
			ipId: ip.id,
			source: LEGACY_CHARACTER_LINK_SOURCE,
		});
		const getPost = vi.fn(async (id: number) =>
			makeDanbooruPost(id, ["series_" + id]),
		);
		const options = {
			apply: true,
			skipCharacterIps: true,
			refetchDanbooru: true,
			limit: 1,
			getPost,
		};
		expect(await reconcileCharacterIps(db, options)).toMatchObject({
			danbooruPostsFetched: 1,
			danbooruPostsSkippedByLimit: 1,
			characterLinkRowsDeleted: 0,
		});
		expect(await db.select().from(characterIpReconciliationPosts)).toHaveLength(
			1,
		);
		expect(await reconcileCharacterIps(db, options)).toMatchObject({
			danbooruPostsFetched: 1,
			danbooruPostsSkippedByLimit: 0,
			danbooruIpsRestored: 2,
			characterLinkRowsDeleted: 1,
		});
		expect(getPost.mock.calls).toEqual([[101], [102]]);
		expect(await db.select().from(characterIpReconciliationPosts)).toEqual([]);
	});

	it("caps fetched Danbooru posts with --limit and resumes cleanly on subsequent runs", async () => {
		const [media1, media2] = await seedSourceAndMedia(["m1.png", "m2.png"]);
		await db.insert(mediaUrls).values([
			{ mediaId: media1.id, url: "https://danbooru.donmai.us/posts/3001" },
			{ mediaId: media2.id, url: "https://danbooru.donmai.us/posts/3002" },
		]);
		const [legacyIp] = await db
			.insert(ips)
			.values({ name: "legacy_ip", source: "danbooru" })
			.returning();
		await db.insert(mediaIps).values([
			{
				mediaId: media1.id,
				ipId: legacyIp.id,
				source: LEGACY_CHARACTER_LINK_SOURCE,
			},
			{
				mediaId: media2.id,
				ipId: legacyIp.id,
				source: LEGACY_CHARACTER_LINK_SOURCE,
			},
		]);

		const getPost = vi.fn(async (postId: number) =>
			makeDanbooruPost(postId, [`series_${postId}`]),
		);

		const run1 = await reconcileCharacterIps(db, {
			apply: true,
			skipCharacterIps: true,
			refetchDanbooru: true,
			limit: 1,
			getPost,
		});

		expect(getPost).toHaveBeenCalledTimes(1);
		expect(getPost).toHaveBeenCalledWith(3001);
		expect(run1).toMatchObject({
			danbooruRefetchCandidates: 2,
			danbooruPostsFetched: 1,
			danbooruPostsSkippedByLimit: 1,
			danbooruIpsRestored: 1,
			characterLinkRowsDeleted: 1,
			characterLinkRowsRetainedOnError: 0,
		});

		// media2 still has its legacy row so the next run picks it up.
		const media2AfterRun1 = await db
			.select({ source: mediaIps.source })
			.from(mediaIps)
			.where(eq(mediaIps.mediaId, media2.id));
		expect(media2AfterRun1).toEqual([{ source: LEGACY_CHARACTER_LINK_SOURCE }]);

		const run2 = await reconcileCharacterIps(db, {
			apply: true,
			skipCharacterIps: true,
			refetchDanbooru: true,
			limit: 1,
			getPost,
		});

		expect(getPost).toHaveBeenCalledTimes(2);
		expect(getPost).toHaveBeenLastCalledWith(3002);
		expect(run2).toMatchObject({
			danbooruRefetchCandidates: 1,
			danbooruPostsFetched: 1,
			danbooruPostsSkippedByLimit: 0,
			danbooruIpsRestored: 1,
			characterLinkRowsDeleted: 1,
		});

		const remainingLegacy = await db
			.select()
			.from(mediaIps)
			.where(eq(mediaIps.source, LEGACY_CHARACTER_LINK_SOURCE));
		expect(remainingLegacy).toEqual([]);
	});
});
