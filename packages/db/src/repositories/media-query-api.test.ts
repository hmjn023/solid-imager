/// <reference types="node" />

import {
	batchMediaDetailsRequestSchema,
	mediaAggregateRequestSchema,
	type BatchMediaDetailsResponse,
} from "@solid-imager/core/media";
import type { SearchGroup } from "@solid-imager/core/search";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
	authorAccounts,
	authors,
	characterIps,
	characters,
	ips,
	mediaAuthors,
	mediaCharacters,
	mediaDetails,
	mediaGenerationInfo,
	mediaIps,
	mediaRegions,
	medias,
	mediaSources,
	mediaTags,
	mediaUrls,
	regionLinks,
	tagBitmaps,
	tagMediaCounts,
	tagNameRedirects,
	tags,
} from "../schema";
import { createTestDatabase } from "../tests/test-database";
import { createMediaRepository } from "./media-repository";

const SOURCE_A = "11111111-1111-4111-8111-000000000001";
const SOURCE_B = "11111111-1111-4111-8111-000000000002";

const MEDIA_1 = "22222222-2222-4222-8222-000000000001";
const MEDIA_2 = "22222222-2222-4222-8222-000000000002";
const MEDIA_3 = "22222222-2222-4222-8222-000000000003";
const MEDIA_4 = "22222222-2222-4222-8222-000000000004";
const MEDIA_MISSING = "22222222-2222-4222-8222-000000000099";

const TAG_ALPHA = "31111111-1111-4111-8111-000000000001";
const TAG_BETA = "31111111-1111-4111-8111-000000000002";
const TAG_GAMMA = "31111111-1111-4111-8111-000000000003";

const CHAR_ALICE = "32222222-2222-4222-8222-000000000001";
const CHAR_BOB = "32222222-2222-4222-8222-000000000002";

const IP_SAGA = "33333333-3333-4333-8333-000000000001";
const IP_NOVA = "33333333-3333-4333-8333-000000000002";

const AUTHOR_MIKA = "34444444-4444-4444-8444-000000000001";
const ACCOUNT_MIKA = "35555555-5555-4555-8555-000000000001";

const REGION_M4 = "44444444-4444-4444-8444-000000000004";

const T0 = new Date("2026-06-01T12:00:00.000Z");
const T1 = new Date("2026-06-02T12:00:00.000Z");

describe("media query APIs (SearchCriterion.sources, #1054, #1055, getTags fix)", () => {
	let testDb: Awaited<ReturnType<typeof createTestDatabase>>;

	beforeAll(async () => {
		testDb = await createTestDatabase();
	});

	afterAll(async () => {
		await testDb.client.close();
	});

	beforeEach(async () => {
		const { database } = testDb;
		await database.delete(regionLinks);
		await database.delete(mediaRegions);
		await database.delete(tagBitmaps);
		await database.delete(tagMediaCounts);
		await database.delete(tagNameRedirects);
		await database.delete(mediaTags);
		await database.delete(mediaCharacters);
		await database.delete(characterIps);
		await database.delete(mediaIps);
		await database.delete(mediaAuthors);
		await database.delete(authorAccounts);
		await database.delete(mediaUrls);
		await database.delete(mediaDetails);
		await database.delete(mediaGenerationInfo);
		await database.delete(medias);
		await database.delete(tags);
		await database.delete(characters);
		await database.delete(ips);
		await database.delete(authors);
		await database.delete(mediaSources);

		await database.insert(mediaSources).values([
			{
				id: SOURCE_A,
				name: "Source A",
				type: "local",
				connectionInfo: { path: "/tmp/a" },
			},
			{
				id: SOURCE_B,
				name: "Source B",
				type: "local",
				connectionInfo: { path: "/tmp/b" },
			},
		]);

		await database.insert(medias).values([
			{
				id: MEDIA_1,
				mediaSourceId: SOURCE_A,
				filePath: "m1.png",
				fileName: "m1.png",
				mediaType: "image",
				width: 1024,
				height: 768,
				fileSize: 1000,
				description: "first",
				createdAt: T0,
				modifiedAt: T1,
				indexedAt: T1,
				status: "active",
			},
			{
				id: MEDIA_2,
				mediaSourceId: SOURCE_A,
				filePath: "m2.png",
				fileName: "m2.png",
				mediaType: "image",
				width: 800,
				height: 600,
				fileSize: 2000,
				description: "second",
				createdAt: T0,
				modifiedAt: T0,
				indexedAt: T0,
				status: "active",
			},
			{
				id: MEDIA_3,
				mediaSourceId: SOURCE_A,
				filePath: "m3.png",
				fileName: "m3.png",
				mediaType: "image",
				width: 640,
				height: 480,
				fileSize: 500,
				description: null,
				createdAt: T1,
				modifiedAt: T1,
				indexedAt: T1,
				status: "active",
			},
			{
				id: MEDIA_4,
				mediaSourceId: SOURCE_B,
				filePath: "m4.png",
				fileName: "m4.png",
				mediaType: "image",
				width: 1920,
				height: 1080,
				fileSize: 3000,
				description: "other source",
				createdAt: T1,
				modifiedAt: T1,
				indexedAt: T1,
				status: "active",
			},
		]);

		await database.insert(tags).values([
			{ id: TAG_ALPHA, name: "alpha", source: "master_alpha" },
			{ id: TAG_BETA, name: "beta", source: "master_beta" },
			{ id: TAG_GAMMA, name: "gamma", source: "master_gamma" },
		]);
		await database
			.insert(tagNameRedirects)
			.values([{ name: "old_alpha", tagId: TAG_ALPHA }]);

		await database.insert(characters).values([
			{ id: CHAR_ALICE, name: "Alice", source: "master_char" },
			{ id: CHAR_BOB, name: "Bob", source: "master_char" },
		]);

		await database.insert(ips).values([
			{ id: IP_SAGA, name: "Saga", source: "master_ip" },
			{ id: IP_NOVA, name: "Nova", source: "master_ip" },
		]);

		// Alice is linked via character_ips to Saga (dictionary) and Nova (manual).
		// Bob has no character_ips links. MEDIA_2 has direct media_ips only for Saga (AI),
		// so Nova must NEVER leak into MEDIA_2.ips.
		await database.insert(characterIps).values([
			{ characterId: CHAR_ALICE, ipId: IP_SAGA, source: "dictionary" },
			{ characterId: CHAR_ALICE, ipId: IP_NOVA, source: "manual" },
		]);

		await database
			.insert(authors)
			.values([
				{ id: AUTHOR_MIKA, name: "Mika", createdAt: T0, updatedAt: T0 },
			]);
		await database.insert(authorAccounts).values([
			{
				id: ACCOUNT_MIKA,
				authorId: AUTHOR_MIKA,
				platform: "danbooru",
				accountId: "mika_art",
				remoteId: "42",
				displayName: "Mika Art",
				profileUrl: "https://danbooru.donmai.us/users/42",
				observedAt: T0,
				createdAt: T0,
				updatedAt: T0,
			},
		]);

		// MEDIA_1: alpha (positive/danbooru + negative/manual), beta (positive/AI),
		//          Alice (manual), Saga (danbooru), Nova (manual)
		// MEDIA_2: alpha (positive/manual), gamma (positive/danbooru),
		//          Alice (danbooru), Bob (AI), Saga (AI)
		// MEDIA_3: no tags, no chars, no IPs (unassigned for every facet)
		// MEDIA_4 (SOURCE_B): no direct tags, region link to alpha only!
		await database.insert(mediaTags).values([
			{
				mediaId: MEDIA_1,
				tagId: TAG_ALPHA,
				tagType: "positive",
				source: "danbooru",
				confidence: 0.9,
			},
			{
				mediaId: MEDIA_1,
				tagId: TAG_ALPHA,
				tagType: "negative",
				source: "manual",
				confidence: null,
			},
			{
				mediaId: MEDIA_1,
				tagId: TAG_BETA,
				tagType: "positive",
				source: "AI",
				confidence: 0.75,
			},
			{
				mediaId: MEDIA_2,
				tagId: TAG_ALPHA,
				tagType: "positive",
				source: "manual",
				confidence: null,
			},
			{
				mediaId: MEDIA_2,
				tagId: TAG_GAMMA,
				tagType: "positive",
				source: "danbooru",
				confidence: 0.95,
			},
		]);

		await database.insert(mediaCharacters).values([
			{
				mediaId: MEDIA_1,
				characterId: CHAR_ALICE,
				source: "manual",
				confidence: null,
			},
			{
				mediaId: MEDIA_2,
				characterId: CHAR_ALICE,
				source: "danbooru",
				confidence: 0.85,
			},
			{
				mediaId: MEDIA_2,
				characterId: CHAR_BOB,
				source: "AI",
				confidence: 0.6,
			},
		]);

		await database.insert(mediaIps).values([
			{
				mediaId: MEDIA_1,
				ipId: IP_SAGA,
				source: "danbooru",
				confidence: 0.8,
			},
			{
				mediaId: MEDIA_1,
				ipId: IP_NOVA,
				source: "manual",
				confidence: null,
			},
			{
				mediaId: MEDIA_2,
				ipId: IP_SAGA,
				source: "AI",
				confidence: 0.5,
			},
		]);

		await database
			.insert(mediaAuthors)
			.values([{ mediaId: MEDIA_1, authorId: AUTHOR_MIKA }]);

		await database.insert(mediaUrls).values([
			{
				mediaId: MEDIA_1,
				url: "https://example.com/posts/1",
				createdAt: T0,
				updatedAt: T0,
			},
		]);

		await database.insert(mediaDetails).values([
			{
				mediaId: MEDIA_1,
				rating: 5,
				favorite: true,
				viewCount: 12,
				lastViewedAt: T1,
			},
			{
				mediaId: MEDIA_2,
				rating: 0,
				favorite: false,
				viewCount: 0,
				lastViewedAt: new Date(0),
			},
		]);

		await database.insert(mediaGenerationInfo).values([
			{
				mediaId: MEDIA_1,
				prompt: "1girl, blue sky",
				negativePrompt: "blurry",
				modelName: "model-v1",
				seed: 12345,
				cfgScale: 7.5,
				steps: 28,
				aiGenerated: true,
				workflow: { huge: "workflow-graph" },
				metadata: { raw: "metadata-blob" },
			},
		]);

		// Registered region on MEDIA_4 linked to TAG_ALPHA (no direct media_tags row).
		await database.insert(mediaRegions).values([
			{
				id: REGION_M4,
				mediaId: MEDIA_4,
				kind: "manual",
				state: "registered",
				x: 0.1,
				y: 0.1,
				width: 0.5,
				height: 0.5,
				sourceModifiedAt: T1,
			},
		]);
		await database
			.insert(regionLinks)
			.values([{ regionId: REGION_M4, tagId: TAG_ALPHA, origin: "manual" }]);
	});

	it("returns media_tags.source from getTags fallback instead of master tags.source", async () => {
		const repo = createMediaRepository(() => testDb.database);
		const mediaTagsResult = await repo.getTags(MEDIA_1);
		const byKey = new Map(
			mediaTagsResult.map((tag) => [`${tag.name}:${tag.type}`, tag.source]),
		);

		expect(byKey.get("alpha:positive")).toBe("danbooru");
		expect(byKey.get("alpha:negative")).toBe("manual");
		expect(byKey.get("beta:positive")).toBe("AI");
	});

	describe("SearchCriterion.sources", () => {
		it("filters tags, characters, and IPs by link source and excludes region-only matches when sources is set", async () => {
			const repo = createMediaRepository(() => testDb.database);

			const withoutSources = await repo.globalSearch({
				condition: {
					type: "group",
					operator: "and",
					children: [
						{
							type: "criterion",
							target: "tag",
							operator: "equals",
							value: "alpha",
						},
					],
				},
				order: "asc",
				offset: 0,
			});
			expect(withoutSources.media.map((m) => m.id).sort()).toEqual([
				MEDIA_1,
				MEDIA_2,
				MEDIA_4,
			]);

			const danbooruTag = await repo.globalSearch({
				condition: {
					type: "group",
					operator: "and",
					children: [
						{
							type: "criterion",
							target: "tag",
							operator: "equals",
							value: "alpha",
							sources: ["danbooru"],
						},
					],
				},
				order: "asc",
				offset: 0,
			});
			expect(danbooruTag.media.map((m) => m.id)).toEqual([MEDIA_1]);
			expect(danbooruTag.total).toBe(1);

			const redirectedDanbooruTag = await repo.globalSearch({
				condition: {
					type: "group",
					operator: "and",
					children: [
						{
							type: "criterion",
							target: "tag",
							operator: "equals",
							value: "old_alpha",
							sources: ["manual"],
						},
					],
				},
				order: "asc",
				offset: 0,
			});
			expect(redirectedDanbooruTag.media.map((m) => m.id).sort()).toEqual([
				MEDIA_1,
				MEDIA_2,
			]);

			const emptySources = await repo.globalSearch({
				condition: {
					type: "group",
					operator: "and",
					children: [
						{
							type: "criterion",
							target: "tag",
							operator: "equals",
							value: "alpha",
							sources: [],
						},
					],
				},
				order: "asc",
				offset: 0,
			});
			expect(emptySources.media).toEqual([]);
			expect(emptySources.total).toBe(0);

			const aiCharacter = await repo.globalSearch({
				condition: {
					type: "group",
					operator: "and",
					children: [
						{
							type: "criterion",
							target: "character",
							operator: "equals",
							value: "Bob",
							sources: ["AI"],
						},
					],
				},
				order: "asc",
				offset: 0,
			});
			expect(aiCharacter.media.map((m) => m.id)).toEqual([MEDIA_2]);

			const manualIp = await repo.globalSearch({
				condition: {
					type: "group",
					operator: "and",
					children: [
						{
							type: "criterion",
							target: "ip",
							operator: "equals",
							value: "Saga",
							sources: ["manual"],
						},
					],
				},
				order: "asc",
				offset: 0,
			});
			expect(manualIp.media).toEqual([]);
		});

		it("bypasses exactTagMatches and tag_bitmaps fast paths when sources is specified", async () => {
			const { database } = testDb;
			const slots = await database
				.select({ id: medias.id, slot: medias.bitmapSlot })
				.from(medias);
			const slot1 = slots.find((s) => s.id === MEDIA_1)?.slot ?? 0;
			const slot2 = slots.find((s) => s.id === MEDIA_2)?.slot ?? 0;

			// Populate misleading bitmap/count rows claiming both MEDIA_1 and MEDIA_2 match alpha & beta.
			const blockBits = Array<string>(4096).fill("0");
			blockBits[slot1 % 4096] = "1";
			blockBits[slot2 % 4096] = "1";
			const bits = blockBits.join("");

			await database.delete(tagBitmaps);
			await database.delete(tagMediaCounts);
			await database.insert(tagMediaCounts).values([
				{ tagId: TAG_ALPHA, mediaCount: 2 },
				{ tagId: TAG_BETA, mediaCount: 2 },
			]);
			await database.insert(tagBitmaps).values([
				{ tagId: TAG_ALPHA, blockNo: Math.floor(slot1 / 4096), bits },
				{ tagId: TAG_BETA, blockNo: Math.floor(slot1 / 4096), bits },
			]);

			const repo = createMediaRepository(() => database);
			const result = await repo.globalSearch({
				condition: {
					type: "group",
					operator: "and",
					children: [
						{
							type: "criterion",
							target: "tag",
							operator: "equals",
							value: "alpha",
							sources: ["danbooru"],
						},
						{
							type: "criterion",
							target: "tag",
							operator: "equals",
							value: "beta",
							sources: ["AI"],
						},
					],
				},
				order: "asc",
				offset: 0,
			});
			expect(result.media.map((m) => m.id)).toEqual([MEDIA_1]);
			expect(result.total).toBe(1);
		});
	});

	describe("aggregateMedia (#1054)", () => {
		it("aggregates distinct media counts, link counts, unassigned counts, and source/type breakdowns", async () => {
			const repo = createMediaRepository(() => testDb.database);
			const input = mediaAggregateRequestSchema.assert({
				sourceId: SOURCE_A,
			});
			const result = await repo.aggregateMedia(input);

			expect(result.totalMedia).toBe(3);

			// Tags: alpha has 3 link rows across 2 distinct media (MEDIA_1 pos+neg, MEDIA_2 pos).
			expect(result.tags).toMatchObject({
				unassignedMediaCount: 1,
				totalDistinct: 3,
				totalLinks: 5,
				truncated: false,
			});
			expect(result.tags?.bySource).toEqual([
				{ source: "danbooru", mediaCount: 2, linkCount: 2 },
				{ source: "manual", mediaCount: 2, linkCount: 2 },
				{ source: "AI", mediaCount: 1, linkCount: 1 },
			]);
			expect(result.tags?.items[0]).toEqual({
				id: TAG_ALPHA,
				name: "alpha",
				mediaCount: 2,
				linkCount: 3,
				bySource: [
					{ source: "manual", mediaCount: 2, linkCount: 2 },
					{ source: "danbooru", mediaCount: 1, linkCount: 1 },
				],
				byType: [
					{ type: "negative", mediaCount: 1, linkCount: 1 },
					{ type: "positive", mediaCount: 2, linkCount: 2 },
				],
			});

			// Characters: Alice (2 media), Bob (1 media), MEDIA_3 unassigned (1).
			expect(result.characters).toEqual({
				unassignedMediaCount: 1,
				totalDistinct: 2,
				totalLinks: 3,
				truncated: false,
				bySource: [
					{ source: "AI", mediaCount: 1, linkCount: 1 },
					{ source: "danbooru", mediaCount: 1, linkCount: 1 },
					{ source: "manual", mediaCount: 1, linkCount: 1 },
				],
				items: [
					{
						id: CHAR_ALICE,
						name: "Alice",
						mediaCount: 2,
						linkCount: 2,
						bySource: [
							{ source: "danbooru", mediaCount: 1, linkCount: 1 },
							{ source: "manual", mediaCount: 1, linkCount: 1 },
						],
					},
					{
						id: CHAR_BOB,
						name: "Bob",
						mediaCount: 1,
						linkCount: 1,
						bySource: [{ source: "AI", mediaCount: 1, linkCount: 1 }],
					},
				],
			});

			// IPs: Saga (2 media: danbooru + AI), Nova (1 media: manual), MEDIA_3 unassigned (1).
			expect(result.ips).toEqual({
				unassignedMediaCount: 1,
				totalDistinct: 2,
				totalLinks: 3,
				truncated: false,
				bySource: [
					{ source: "AI", mediaCount: 1, linkCount: 1 },
					{ source: "danbooru", mediaCount: 1, linkCount: 1 },
					{ source: "manual", mediaCount: 1, linkCount: 1 },
				],
				items: [
					{
						id: IP_SAGA,
						name: "Saga",
						mediaCount: 2,
						linkCount: 2,
						bySource: [
							{ source: "AI", mediaCount: 1, linkCount: 1 },
							{ source: "danbooru", mediaCount: 1, linkCount: 1 },
						],
					},
					{
						id: IP_NOVA,
						name: "Nova",
						mediaCount: 1,
						linkCount: 1,
						bySource: [{ source: "manual", mediaCount: 1, linkCount: 1 }],
					},
				],
			});

			// Verify parity with single-item getDetails across SOURCE_A.
			const detailTagLinks = new Map<string, Set<string>>();
			for (const mediaId of [MEDIA_1, MEDIA_2, MEDIA_3]) {
				const details = await repo.getDetails(mediaId);
				for (const tag of details?.tags ?? []) {
					const set = detailTagLinks.get(tag.id) ?? new Set<string>();
					set.add(mediaId);
					detailTagLinks.set(tag.id, set);
				}
			}
			for (const item of result.tags?.items ?? []) {
				expect(item.mediaCount).toBe(detailTagLinks.get(item.id)?.size ?? 0);
			}
		});

		it("supports facet selection, tagTypes, sources filtering, top-N truncation, and region-matched totalMedia", async () => {
			const repo = createMediaRepository(() => testDb.database);

			const topOne = await repo.aggregateMedia(
				mediaAggregateRequestSchema.assert({
					sourceId: SOURCE_A,
					include: ["tags"],
					limit: 1,
				}),
			);
			expect(topOne.characters).toBeUndefined();
			expect(topOne.ips).toBeUndefined();
			expect(topOne.tags?.totalDistinct).toBe(3);
			expect(topOne.tags?.items).toHaveLength(1);
			expect(topOne.tags?.truncated).toBe(true);
			expect(topOne.tags?.items[0]?.name).toBe("alpha");

			const negativeOnly = await repo.aggregateMedia(
				mediaAggregateRequestSchema.assert({
					sourceId: SOURCE_A,
					include: ["tags"],
					tagTypes: ["negative"],
				}),
			);
			expect(negativeOnly.tags?.unassignedMediaCount).toBe(2);
			expect(negativeOnly.tags?.totalDistinct).toBe(1);
			expect(negativeOnly.tags?.totalLinks).toBe(1);
			expect(negativeOnly.tags?.items[0]?.byType).toEqual([
				{ type: "negative", mediaCount: 1, linkCount: 1 },
			]);

			const danbooruOnly = await repo.aggregateMedia(
				mediaAggregateRequestSchema.assert({
					sourceId: SOURCE_A,
					sources: ["danbooru"],
				}),
			);
			expect(danbooruOnly.tags?.totalLinks).toBe(2);
			expect(danbooruOnly.tags?.unassignedMediaCount).toBe(1);
			expect(danbooruOnly.characters?.totalLinks).toBe(1);
			expect(danbooruOnly.characters?.unassignedMediaCount).toBe(2);
			expect(danbooruOnly.ips?.totalLinks).toBe(1);
			expect(danbooruOnly.ips?.unassignedMediaCount).toBe(2);

			const emptySources = await repo.aggregateMedia(
				mediaAggregateRequestSchema.assert({
					sourceId: SOURCE_A,
					sources: [],
					tagTypes: [],
				}),
			);
			expect(emptySources.totalMedia).toBe(3);
			expect(emptySources.tags).toEqual({
				unassignedMediaCount: 3,
				totalDistinct: 0,
				totalLinks: 0,
				truncated: false,
				bySource: [],
				items: [],
			});

			const condition: SearchGroup = {
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "tag",
						operator: "equals",
						value: "alpha",
					},
				],
			};
			const globalWithRegion = await repo.aggregateMedia(
				mediaAggregateRequestSchema.assert({
					condition,
					include: ["tags"],
				}),
			);
			// MEDIA_4 matches via region link (same as media.search),
			// but has no direct media_tags row so it is counted as unassigned.
			expect(globalWithRegion.totalMedia).toBe(3);
			expect(globalWithRegion.tags?.unassignedMediaCount).toBe(1);

			const noFacets = await repo.aggregateMedia(
				mediaAggregateRequestSchema.assert({
					sourceId: SOURCE_A,
					include: [],
				}),
			);
			expect(noFacets).toEqual({ totalMedia: 3 });

			const zeroMatches = await repo.aggregateMedia(
				mediaAggregateRequestSchema.assert({
					sourceId: SOURCE_A,
					condition: {
						type: "group",
						operator: "and",
						children: [
							{
								type: "criterion",
								target: "fileName",
								operator: "equals",
								value: "does-not-exist.png",
							},
						],
					},
				}),
			);
			expect(zeroMatches.totalMedia).toBe(0);
			expect(zeroMatches.tags?.unassignedMediaCount).toBe(0);
			expect(zeroMatches.tags?.items).toEqual([]);
		});
	});

	describe("getBatchDetails (#1055)", () => {
		it("preserves 1-to-1 order, handles found/not_found/source_mismatch, and matches getDetails provenance", async () => {
			const repo = createMediaRepository(() => testDb.database);
			const input = batchMediaDetailsRequestSchema.assert({
				items: [
					{ sourceId: SOURCE_A, mediaId: MEDIA_1 },
					{ sourceId: SOURCE_A, mediaId: MEDIA_MISSING },
					{ sourceId: SOURCE_B, mediaId: MEDIA_1 },
					{ sourceId: SOURCE_A, mediaId: MEDIA_2 },
					{ sourceId: SOURCE_A, mediaId: MEDIA_1 },
				],
			});

			const batch: BatchMediaDetailsResponse =
				await repo.getBatchDetails(input);
			expect(batch.results).toHaveLength(5);

			expect(batch.results[0]?.status).toBe("found");
			expect(batch.results[1]).toEqual({
				sourceId: SOURCE_A,
				mediaId: MEDIA_MISSING,
				status: "not_found",
			});
			expect(batch.results[2]).toEqual({
				sourceId: SOURCE_B,
				mediaId: MEDIA_1,
				status: "source_mismatch",
			});
			expect("media" in (batch.results[2] ?? {})).toBe(false);
			expect(batch.results[3]?.status).toBe("found");
			expect(batch.results[4]?.status).toBe("found");

			const first = batch.results[0];
			const single = await repo.getDetails(MEDIA_1);
			expect(first?.status).toBe("found");
			if (first?.status === "found" && single) {
				expect(first.media.width).toBe(single.width);
				expect(first.media.height).toBe(single.height);
				expect(first.media.modifiedAt.getTime()).toBe(
					single.modifiedAt.getTime(),
				);
				expect(first.media.activity).toEqual(single.activity);
				expect(first.media.authors).toEqual(single.authors);
				expect(first.media.urls).toEqual(single.urls);
				// Heavy workflow & metadata excluded by default.
				expect(first.media.generationInfo).toBeUndefined();
				expect(first.media.generationSummary).toEqual({
					mediaId: MEDIA_1,
					prompt: "1girl, blue sky",
					negativePrompt: "blurry",
					loras: null,
					vae: null,
					hypernetworks: null,
					embeddings: null,
					aiGenerated: true,
					modelName: "model-v1",
					seed: 12345,
					cfgScale: 7.5,
					steps: 28,
				});
				const sortTagSummary = (
					list: {
						id: string;
						type: string;
						source: string;
						confidence?: number | null;
					}[],
				) =>
					list
						.map((t) => ({
							id: t.id,
							type: t.type,
							source: t.source,
							confidence: t.confidence,
						}))
						.sort(
							(a, b) =>
								a.type.localeCompare(b.type) || a.id.localeCompare(b.id),
						);
				expect(sortTagSummary(first.media.tags ?? [])).toEqual(
					sortTagSummary(single.tags),
				);
				expect(
					new Map(first.media.characters?.map((c) => [c.id, c.linkSource])),
				).toEqual(new Map(single.characters.map((c) => [c.id, c.linkSource])));
				expect(
					new Map(first.media.characters?.map((c) => [c.id, c.ips])),
				).toEqual(new Map(single.characters.map((c) => [c.id, c.ips])));
				expect(
					new Map(first.media.ips?.map((ip) => [ip.id, ip.linkSource])),
				).toEqual(new Map(single.ips.map((ip) => [ip.id, ip.linkSource])));
			}

			// Verify character_ips are returned under characters[].ips (sorted name asc, id asc)
			// while media.ips remains strictly direct media_ips only.
			const second = batch.results[3];
			const singleSecond = await repo.getDetails(MEDIA_2);
			expect(second?.status).toBe("found");
			expect(singleSecond).not.toBeNull();
			if (second?.status === "found" && singleSecond) {
				expect(second.media.generationSummary).toBeNull();
				expect(second.media.activity?.lastViewedAt).toBeNull();

				const expectedAliceIps = [
					{ id: IP_NOVA, name: "Nova", linkSource: "manual" },
					{ id: IP_SAGA, name: "Saga", linkSource: "dictionary" },
				];
				expect(singleSecond.ips.map((ip) => [ip.id, ip.linkSource])).toEqual([
					[IP_SAGA, "AI"],
				]);
				expect(second.media.ips?.map((ip) => [ip.id, ip.linkSource])).toEqual([
					[IP_SAGA, "AI"],
				]);

				const singleAlice = singleSecond.characters.find(
					(c) => c.id === CHAR_ALICE,
				);
				const batchAlice = second.media.characters?.find(
					(c) => c.id === CHAR_ALICE,
				);
				const singleBob = singleSecond.characters.find(
					(c) => c.id === CHAR_BOB,
				);
				const batchBob = second.media.characters?.find(
					(c) => c.id === CHAR_BOB,
				);
				expect(singleAlice?.ips).toEqual(expectedAliceIps);
				expect(batchAlice?.ips).toEqual(expectedAliceIps);
				expect(singleBob?.ips).toEqual([]);
				expect(batchBob?.ips).toEqual([]);
			}
		});

		it("supports explicit section selection and bulk queries without N+1", async () => {
			const originalQuery = testDb.client.query.bind(testDb.client);
			let queryCount = 0;
			testDb.client.query = ((...args: Parameters<typeof originalQuery>) => {
				queryCount += 1;
				return originalQuery(...args);
			}) as typeof testDb.client.query;

			try {
				const repo = createMediaRepository(() => testDb.database);

				// Empty batch executes zero SQL queries.
				queryCount = 0;
				expect(await repo.getBatchDetails({ items: [] })).toEqual({
					results: [],
				});
				expect(queryCount).toBe(0);

				// Source mismatch only executes just the medias lookup (no relation queries).
				queryCount = 0;
				const mismatchOnly = await repo.getBatchDetails({
					items: [{ sourceId: SOURCE_B, mediaId: MEDIA_1 }],
				});
				expect(mismatchOnly.results[0]?.status).toBe("source_mismatch");
				expect(queryCount).toBe(1);

				// Base-only (`include: []`) executes just 1 SQL query even for multiple items.
				queryCount = 0;
				const baseOnly = await repo.getBatchDetails({
					items: [
						{ sourceId: SOURCE_A, mediaId: MEDIA_1 },
						{ sourceId: SOURCE_A, mediaId: MEDIA_2 },
						{ sourceId: SOURCE_A, mediaId: MEDIA_3 },
					],
					include: [],
				});
				expect(queryCount).toBe(1);
				if (baseOnly.results[0]?.status === "found") {
					expect(baseOnly.results[0].media.tags).toBeUndefined();
					expect(baseOnly.results[0].media.generationSummary).toBeUndefined();
				}

				// Explicit generationInfo returns heavy workflow & metadata and skips unselected sections.
				queryCount = 0;
				const withInfo = await repo.getBatchDetails({
					items: [
						{ sourceId: SOURCE_A, mediaId: MEDIA_1 },
						{ sourceId: SOURCE_A, mediaId: MEDIA_2 },
					],
					include: ["generationInfo"],
				});
				expect(queryCount).toBe(2);
				if (withInfo.results[0]?.status === "found") {
					expect(withInfo.results[0].media.generationInfo?.workflow).toEqual({
						huge: "workflow-graph",
					});
					expect(withInfo.results[0].media.generationInfo?.metadata).toEqual({
						raw: "metadata-blob",
					});
					expect(withInfo.results[0].media.tags).toBeUndefined();
				}

				// Skipping characters skips both mediaCharacters and characterIps queries.
				queryCount = 0;
				const ipsOnly = await repo.getBatchDetails({
					items: [
						{ sourceId: SOURCE_A, mediaId: MEDIA_1 },
						{ sourceId: SOURCE_A, mediaId: MEDIA_2 },
					],
					include: ["ips"],
				});
				expect(queryCount).toBe(2);
				if (ipsOnly.results[0]?.status === "found") {
					expect(ipsOnly.results[0].media.characters).toBeUndefined();
				}

				// Media with 0 characters skips the characterIps query (medias + mediaCharacters = 2).
				queryCount = 0;
				const zeroChars = await repo.getBatchDetails({
					items: [{ sourceId: SOURCE_A, mediaId: MEDIA_3 }],
					include: ["characters"],
				});
				expect(queryCount).toBe(2);
				if (zeroChars.results[0]?.status === "found") {
					expect(zeroChars.results[0].media.characters).toEqual([]);
				}

				// Batching characterIps executes exactly 1 query regardless of media/character count.
				queryCount = 0;
				await repo.getBatchDetails({
					items: [{ sourceId: SOURCE_A, mediaId: MEDIA_1 }],
					include: ["characters"],
				});
				const oneCharMediaQueries = queryCount;
				expect(oneCharMediaQueries).toBe(3);

				queryCount = 0;
				await repo.getBatchDetails({
					items: [
						{ sourceId: SOURCE_A, mediaId: MEDIA_1 },
						{ sourceId: SOURCE_A, mediaId: MEDIA_2 },
					],
					include: ["characters"],
				});
				expect(queryCount).toBe(oneCharMediaQueries);

				// Full default query count is independent of batch size (bulk inArray, not N+1).
				queryCount = 0;
				await repo.getBatchDetails({
					items: [{ sourceId: SOURCE_A, mediaId: MEDIA_1 }],
				});
				const oneItemQueries = queryCount;

				queryCount = 0;
				await repo.getBatchDetails({
					items: [
						{ sourceId: SOURCE_A, mediaId: MEDIA_1 },
						{ sourceId: SOURCE_A, mediaId: MEDIA_2 },
						{ sourceId: SOURCE_A, mediaId: MEDIA_3 },
					],
				});
				const threeItemQueries = queryCount;
				expect(threeItemQueries).toBe(oneItemQueries);
			} finally {
				testDb.client.query = originalQuery;
			}
		});
	});
});
