import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMediaProcessingService } from "@solid-imager/application/media-processing";
import { db } from "@solid-imager/backend/db";
import {
	AuthorRepository,
	DrizzleCharacterRepository,
	DrizzleSourceRepository,
	IpRepository,
	JobRepository,
	MediaRepository,
	ProjectRepository,
	TagDictionaryRepository,
	TagRepository,
} from "@solid-imager/backend/db/repositories";
import { DrizzleTransactionManager } from "@solid-imager/backend/db/transaction-manager";
import { services } from "@solid-imager/backend/service-registry";
import { BackupService } from "@solid-imager/backend/services/backup-service";
import { syncExistingCharacterIpsFromDictionary } from "@solid-imager/backend/services/tag-dictionary-service";
import {
	batchMediaDetailsRequestSchema,
	mediaAggregateRequestSchema,
	type MediaDumpItem,
} from "@solid-imager/core/media";
import type { SearchGroup } from "@solid-imager/core/search";
import {
	characterIps,
	characters,
	ips,
	mediaIps,
	mediaSources,
	mediaTags,
	tagDictionaryCharacterIps,
	tagDictionaryTags,
	tags,
} from "@solid-imager/db/schema";

const SOURCE_ID = "abcdefab-8888-4888-8888-000000000001";

async function readNdjsonDump(
	stream: ReadableStream<Uint8Array>,
): Promise<MediaDumpItem[]> {
	const text = (await new Response(stream).text()).trim();
	if (!text) return [];
	return text.split("\n").map((line) => JSON.parse(line) as MediaDumpItem);
}

describe("Issue #1050 end-to-end consistency (provenance, dictionary, query APIs, scoped export)", () => {
	let tempDir: string;

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), "solid-imager-e2e-1050-"));
		const png = await sharp({
			create: {
				width: 16,
				height: 16,
				channels: 4,
				background: { r: 100, g: 150, b: 200, alpha: 1 },
			},
		})
			.png()
			.toBuffer();
		await writeFile(join(tempDir, "danbooru.png"), png);
		await writeFile(join(tempDir, "mixed.png"), png);

		services.reset();
		services.registerMediaRepository(MediaRepository);
		services.registerSourceRepository(DrizzleSourceRepository);
		services.registerTagRepository(TagRepository);
		services.registerAuthorRepository(AuthorRepository);
		services.registerProjectRepository(ProjectRepository);
		services.registerCharacterRepository(DrizzleCharacterRepository);
		services.registerIpRepository(IpRepository);
		services.registerJobRepository(JobRepository);

		await db.insert(mediaSources).values({
			id: SOURCE_ID,
			name: "Consistency Source",
			type: "local",
			connectionInfo: { path: tempDir },
		});

		await db.insert(tagDictionaryTags).values([
			{
				name: "dict_heroine",
				category: 4,
				postCount: 1200,
				japanese: "辞書ヒロイン",
				aliases: ["heroine_alias"],
				searchText: "dict_heroine heroine_alias 辞書ヒロイン",
			},
			{
				name: "dict_franchise",
				category: 3,
				postCount: 3400,
				japanese: "辞書作品",
				aliases: [],
				searchText: "dict_franchise 辞書作品",
			},
		]);

		await db.insert(tagDictionaryCharacterIps).values([
			{ characterName: "dict_heroine", ipName: "dict_franchise" },
			{ characterName: "late_heroine", ipName: "manual_ip" },
			{ characterName: "late_heroine", ipName: "dict_only_ip" },
		]);
	});

	afterEach(async () => {
		await db.delete(mediaSources).where(eq(mediaSources.id, SOURCE_ID));
		await db.delete(characters).where(eq(characters.name, "dict_heroine"));
		await db.delete(characters).where(eq(characters.name, "late_heroine"));
		await db.delete(ips).where(eq(ips.name, "dict_franchise"));
		await db.delete(ips).where(eq(ips.name, "direct_ip"));
		await db.delete(ips).where(eq(ips.name, "manual_ip"));
		await db.delete(ips).where(eq(ips.name, "dict_only_ip"));
		await db.delete(tags).where(eq(tags.name, "sky"));
		await db
			.delete(tagDictionaryCharacterIps)
			.where(eq(tagDictionaryCharacterIps.characterName, "dict_heroine"));
		await db
			.delete(tagDictionaryCharacterIps)
			.where(eq(tagDictionaryCharacterIps.characterName, "late_heroine"));
		await db
			.delete(tagDictionaryTags)
			.where(eq(tagDictionaryTags.name, "dict_heroine"));
		await db
			.delete(tagDictionaryTags)
			.where(eq(tagDictionaryTags.name, "dict_franchise"));
		services.reset();
		await rm(tempDir, { recursive: true, force: true });
	});

	it("keeps provenance, dictionary character_ips, SearchCriterion.sources, aggregate, batchGetDetails, and scoped export consistent", async () => {
		const processingService = createMediaProcessingService({
			transactionManager: DrizzleTransactionManager,
			sourceRepo: DrizzleSourceRepository,
			mediaRepo: MediaRepository,
			tagRepo: TagRepository,
			authorRepo: AuthorRepository,
			characterRepo: DrizzleCharacterRepository,
			ipRepo: IpRepository,
			projectRepo: ProjectRepository,
			tagDictionaryRepo: TagDictionaryRepository,
			jobRepo: {
				...JobRepository,
				requestMediaProcessing: vi.fn().mockResolvedValue(undefined),
			},
			mediaStorage: {
				getFileMetadata: vi.fn().mockResolvedValue({
					width: 16,
					height: 16,
					size: 128,
					createdAt: new Date("2026-07-01T00:00:00.000Z"),
					modifiedAt: new Date("2026-07-01T00:00:00.000Z"),
				}),
			} as unknown as Parameters<
				typeof createMediaProcessingService
			>[0]["mediaStorage"],
			supportedExtensions: {
				image: [".png"],
				video: [],
				audio: [],
			},
			publishSourceEvent: vi.fn(),
		});

		const danbooruMedia = await processingService.registerAndProcess(
			SOURCE_ID,
			"danbooru.png",
			{
				tags: [{ name: "sky", type: "positive", source: "danbooru" }],
				characters: [{ name: "dict_heroine", source: "danbooru" }],
				ips: [{ name: "direct_ip", source: "danbooru" }],
			},
		);

		const mixedMedia = await processingService.registerAndProcess(
			SOURCE_ID,
			"mixed.png",
			{
				tags: [
					{ name: "sky", type: "positive", source: "AI" },
					{ name: "sky", type: "positive", source: "manual" },
				],
				characters: [{ name: "dict_heroine", source: "AI" }],
			},
		);

		// Re-applying lower-ranked AI provenance must not overwrite manual tag.
		await processingService.addContextMetadataToExistingMedia(mixedMedia.id, {
			tags: [{ name: "sky", type: "positive", source: "AI" }],
		});

		const [skyTag] = await db.select().from(tags).where(eq(tags.name, "sky"));
		expect(skyTag).toBeDefined();

		const [danbooruTagLink] = await db
			.select()
			.from(mediaTags)
			.where(
				and(
					eq(mediaTags.mediaId, danbooruMedia.id),
					eq(mediaTags.tagId, skyTag.id),
				),
			);
		expect(danbooruTagLink?.source).toBe("danbooru");

		const [mixedTagLink] = await db
			.select()
			.from(mediaTags)
			.where(
				and(
					eq(mediaTags.mediaId, mixedMedia.id),
					eq(mediaTags.tagId, skyTag.id),
				),
			);
		expect(mixedTagLink?.source).toBe("manual");

		// Dictionary character -> IP links live in character_ips with source "dictionary", never media_ips.
		const heroine = await DrizzleCharacterRepository.findByName("dict_heroine");
		const dictFranchise = await IpRepository.findByName("dict_franchise");
		const directIp = await IpRepository.findByName("direct_ip");
		if (!heroine || !dictFranchise || !directIp) {
			throw new Error("Expected heroine, dictFranchise, and directIp to exist");
		}

		const heroineIpLinks = await db
			.select()
			.from(characterIps)
			.where(eq(characterIps.characterId, heroine.id));
		expect(heroineIpLinks).toEqual([
			expect.objectContaining({
				characterId: heroine.id,
				ipId: dictFranchise.id,
				source: "dictionary",
			}),
		]);

		const danbooruMediaIps = await db
			.select()
			.from(mediaIps)
			.where(eq(mediaIps.mediaId, danbooruMedia.id));
		expect(danbooruMediaIps).toEqual([
			expect.objectContaining({
				mediaId: danbooruMedia.id,
				ipId: directIp.id,
				source: "danbooru",
			}),
		]);

		const mixedMediaIps = await db
			.select()
			.from(mediaIps)
			.where(eq(mediaIps.mediaId, mixedMedia.id));
		expect(mixedMediaIps).toEqual([]);

		// Dictionary refresh sync adds missing dictionary links without overwriting manual character_ips.
		const manualIp = await IpRepository.create({
			name: "manual_ip",
			description: "",
			source: "manual",
		});
		const lateHeroine = await DrizzleCharacterRepository.create({
			name: "late_heroine",
			description: "",
			source: "manual",
			ipIds: [manualIp.id],
		});
		await syncExistingCharacterIpsFromDictionary();

		const dictOnlyIp = await IpRepository.findByName("dict_only_ip");
		if (!dictOnlyIp) {
			throw new Error("Expected dictOnlyIp to exist");
		}
		const lateHeroineLinks = await db
			.select()
			.from(characterIps)
			.where(eq(characterIps.characterId, lateHeroine.id));
		expect(lateHeroineLinks).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					ipId: manualIp.id,
					source: "manual",
				}),
				expect.objectContaining({
					ipId: dictOnlyIp.id,
					source: "dictionary",
				}),
			]),
		);

		// Dictionary resolve API works on the seeded local dictionary.
		const resolved = await TagDictionaryRepository.resolveNames([
			"heroine_alias",
			"dict_franchise",
		]);
		expect(resolved.results).toEqual([
			expect.objectContaining({
				input: "heroine_alias",
				status: "matched",
				matchKind: "alias",
				entry: expect.objectContaining({ name: "dict_heroine" }),
			}),
			expect.objectContaining({
				input: "dict_franchise",
				status: "matched",
				matchKind: "exact",
				entry: expect.objectContaining({ name: "dict_franchise" }),
			}),
		]);

		// Query APIs & scoped export agree on the exact same media & provenance.
		const condition: SearchGroup = {
			type: "group",
			operator: "and",
			children: [
				{
					type: "criterion",
					target: "tag",
					operator: "equals",
					value: "sky",
					sources: ["danbooru"],
				},
			],
		};

		const searchResult = await MediaRepository.search(SOURCE_ID, {
			condition,
			limit: 50,
			offset: 0,
			order: "desc",
		});
		expect(searchResult.media.map((m) => m.id)).toEqual([danbooruMedia.id]);

		const aggregate = await MediaRepository.aggregateMedia(
			mediaAggregateRequestSchema.assert({
				sourceId: SOURCE_ID,
				condition,
			}),
		);
		expect(aggregate.totalMedia).toBe(1);
		expect(aggregate.tags?.items).toEqual([
			expect.objectContaining({ name: "sky", mediaCount: 1, linkCount: 1 }),
		]);
		expect(aggregate.characters?.items).toEqual([
			expect.objectContaining({
				name: "dict_heroine",
				mediaCount: 1,
				linkCount: 1,
			}),
		]);
		expect(aggregate.ips?.items).toEqual([
			expect.objectContaining({
				name: "direct_ip",
				mediaCount: 1,
				linkCount: 1,
			}),
		]);

		const expectedHeroineIps = [
			{
				id: dictFranchise.id,
				name: "dict_franchise",
				linkSource: "dictionary",
			},
		];

		const danbooruDetails = await MediaRepository.getDetails(danbooruMedia.id);
		const mixedDetails = await MediaRepository.getDetails(mixedMedia.id);
		expect(danbooruDetails).toMatchObject({
			id: danbooruMedia.id,
			tags: [expect.objectContaining({ name: "sky", source: "danbooru" })],
			characters: [
				expect.objectContaining({
					name: "dict_heroine",
					linkSource: "danbooru",
					ips: expectedHeroineIps,
				}),
			],
			ips: [
				expect.objectContaining({
					id: directIp.id,
					name: "direct_ip",
					linkSource: "danbooru",
				}),
			],
		});
		expect(mixedDetails).toMatchObject({
			id: mixedMedia.id,
			tags: [expect.objectContaining({ name: "sky", source: "manual" })],
			characters: [
				expect.objectContaining({
					name: "dict_heroine",
					linkSource: "AI",
					ips: expectedHeroineIps,
				}),
			],
			ips: [],
		});

		const batch = await MediaRepository.getBatchDetails(
			batchMediaDetailsRequestSchema.assert({
				items: [
					{
						sourceId: SOURCE_ID.toUpperCase(),
						mediaId: danbooruMedia.id.toUpperCase(),
					},
					{ sourceId: SOURCE_ID, mediaId: mixedMedia.id },
				],
			}),
		);
		expect(batch.results[0]).toMatchObject({
			status: "found",
			media: {
				id: danbooruMedia.id,
				tags: [{ name: "sky", source: "danbooru" }],
				characters: [
					{
						name: "dict_heroine",
						linkSource: "danbooru",
						ips: expectedHeroineIps,
					},
				],
				ips: [
					{
						id: directIp.id,
						name: "direct_ip",
						linkSource: "danbooru",
					},
				],
			},
		});
		expect(batch.results[1]).toMatchObject({
			status: "found",
			media: {
				id: mixedMedia.id,
				tags: [{ name: "sky", source: "manual" }],
				characters: [
					{
						name: "dict_heroine",
						linkSource: "AI",
						ips: expectedHeroineIps,
					},
				],
				ips: [],
			},
		});

		const dumpStream = await BackupService.createDump(SOURCE_ID, "ndjson", {
			scope: { type: "search", condition },
			provenance: { sources: ["danbooru"] },
		});
		const dumpItems = await readNdjsonDump(dumpStream);
		expect(dumpItems).toHaveLength(1);
		expect(dumpItems[0].fileName).toBe("danbooru.png");
		expect(dumpItems[0].tags).toEqual([
			expect.objectContaining({ name: "sky", source: "danbooru" }),
		]);
		expect(dumpItems[0].characters).toEqual([
			expect.objectContaining({
				name: "dict_heroine",
				source: "danbooru",
				linkedIps: ["dict_franchise"],
			}),
		]);
		expect(dumpItems[0].ips).toEqual([
			expect.objectContaining({ name: "direct_ip", source: "danbooru" }),
		]);
	});
});
