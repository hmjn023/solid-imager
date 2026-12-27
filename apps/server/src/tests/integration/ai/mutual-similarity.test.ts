import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "@orpc/server";
import { CcipVectorService } from "@solid-imager/application/ccip";
import { EmbeddingSearchService } from "@solid-imager/application/embeddings";
import { defaultAppConfig } from "@solid-imager/core/config";
import {
	CCIP_EMBEDDING_VERSION,
	CCIP_MODEL,
	EMBEDDING_GEMMA_DIMENSIONS,
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
} from "@solid-imager/core/search";
import { regionVectorRevision } from "@solid-imager/db";
import {
	ccipEmbeddings,
	characters,
	imageEmbeddings,
	ips,
	mediaRegions,
	medias,
	mediaSources,
	regionImageEmbeddings,
	regionLinks,
	regionProcessingStates,
	tags,
} from "@solid-imager/db/schema";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PostgresCcipVectorStore } from "@solid-imager/backend/ai/postgres-ccip-vector-store";
import { PostgresEmbeddingStore } from "@solid-imager/backend/ai/postgres-embedding-store";
import { aiRouter } from "@solid-imager/backend/api/routers/ai-router";
import { db } from "@solid-imager/backend/db";
import {
	DrizzleSourceRepository,
	MediaRepository,
} from "@solid-imager/backend/db/repositories";
import { vectorInput } from "@solid-imager/backend/jobs/region-vectors";
import { regionSource } from "@solid-imager/backend/services/region-source";
import { readCurrentRegionAnchorVector } from "@solid-imager/backend/services/similar-regions";

let activeConfig = defaultAppConfig;
vi.mock("@solid-imager/backend/service-registry", () => ({
	services: { getConfigService: () => ({ getConfig: () => activeConfig }) },
}));

function unitVector(first: number, second = 0): number[] {
	return Array.from({ length: EMBEDDING_GEMMA_DIMENSIONS }, (_, index) => {
		if (index === 0) return first;
		if (index === 1) return second;
		return 0;
	});
}

describe("mutual media and region similarity search", () => {
	const sourceA = crypto.randomUUID();
	const sourceB = crypto.randomUUID();
	const anchorMediaId = crypto.randomUUID();
	const cropOnlyMediaId = crypto.randomUUID();
	const fullAndCloserCropMediaId = crypto.randomUUID();
	const crossSourceMediaId = crypto.randomUUID();
	const modifiedAt = new Date("2026-08-01T00:00:00.000Z");
	const extractedAt = new Date("2026-08-01T01:00:00.000Z");

	let root: string;
	let anchorRegionId: string;
	let registeredCropId: string;
	let candidateCropId: string;
	let closerCropId: string;
	let farFullRegionId: string;
	let crossSourceCropId: string;
	let crossSourceFullRegionId: string;

	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), "mutual-similarity-"));
		await db.insert(mediaSources).values([
			{
				id: sourceA,
				name: "Source A",
				type: "local",
				connectionInfo: { path: root },
			},
			{
				id: sourceB,
				name: "Source B",
				type: "local",
				connectionInfo: { path: root },
			},
		]);
		const items = [
			{ id: anchorMediaId, sourceId: sourceA, fileName: "anchor.png" },
			{ id: cropOnlyMediaId, sourceId: sourceA, fileName: "crop-only.png" },
			{
				id: fullAndCloserCropMediaId,
				sourceId: sourceA,
				fileName: "both-full-and-crop.png",
			},
			{
				id: crossSourceMediaId,
				sourceId: sourceB,
				fileName: "cross-source.png",
			},
		];
		for (const item of items) {
			await sharp({
				create: { width: 64, height: 64, channels: 3, background: "white" },
			})
				.png()
				.toFile(join(root, item.fileName));
			await db.insert(medias).values({
				id: item.id,
				mediaSourceId: item.sourceId,
				fileName: item.fileName,
				filePath: item.fileName,
				mediaType: "image",
				width: 64,
				height: 64,
				modifiedAt,
			});
		}

		const fullRegions = await db
			.insert(mediaRegions)
			.values([
				{
					mediaId: anchorMediaId,
					kind: "full",
					sourceModifiedAt: modifiedAt,
					sourceRevision: (await regionSource(anchorMediaId)).revision,
				},
				{
					mediaId: fullAndCloserCropMediaId,
					kind: "full",
					sourceModifiedAt: modifiedAt,
					sourceRevision: (await regionSource(fullAndCloserCropMediaId))
						.revision,
				},
				{
					mediaId: crossSourceMediaId,
					kind: "full",
					sourceModifiedAt: modifiedAt,
					sourceRevision: (await regionSource(crossSourceMediaId)).revision,
				},
			])
			.returning();
		const [anchorFullRegion, farFullRegion, crossSourceFullRegion] =
			fullRegions;
		if (!anchorFullRegion || !farFullRegion || !crossSourceFullRegion) {
			throw new Error("Expected 3 full regions");
		}
		farFullRegionId = farFullRegion.id;
		crossSourceFullRegionId = crossSourceFullRegion.id;

		const insertCrop = async (params: {
			mediaId: string;
			state: "registered" | "candidate";
			x: number;
			label: string;
			vector: number[];
			readyGemma?: boolean;
			readyCcip?: boolean;
		}) => {
			const src = await regionSource(params.mediaId);
			const [region] = await db
				.insert(mediaRegions)
				.values({
					mediaId: params.mediaId,
					kind: "manual",
					state: params.state,
					label: params.label,
					x: params.x,
					y: 0,
					width: 0.4,
					height: 1,
					sourceModifiedAt: src.modifiedAt,
					sourceRevision: src.revision,
				})
				.returning();
			const readyCcip = params.readyCcip ?? true;
			const readyGemma = params.readyGemma ?? true;
			for (const [taskKind, ready] of [
				["ccip", readyCcip] as const,
				["gemma2", readyGemma] as const,
			]) {
				const input = vectorInput(src, region, taskKind);
				const rev = regionVectorRevision(input);
				await db.insert(regionProcessingStates).values({
					input,
					regionId: region.id,
					taskKind,
					status: ready ? "ready" : "unverified",
					availableAt: null,
					requestedRevision: rev,
					completedRevision: ready ? rev : null,
				});
			}
			await db.insert(ccipEmbeddings).values({
				regionId: region.id,
				embedding: params.vector,
				model: CCIP_MODEL,
				embeddingVersion: CCIP_EMBEDDING_VERSION,
				mediaModifiedAt: src.modifiedAt,
				extractedAt,
			});
			await db.insert(regionImageEmbeddings).values({
				regionId: region.id,
				embedding: params.vector,
				model: EMBEDDING_GEMMA_MODEL,
				version: EMBEDDING_GEMMA_VERSION,
				mediaModifiedAt: src.modifiedAt,
				extractedAt,
			});
			return region.id;
		};

		anchorRegionId = await insertCrop({
			mediaId: anchorMediaId,
			state: "registered",
			x: 0,
			label: "Anchor crop",
			vector: unitVector(1, 0),
		});
		registeredCropId = await insertCrop({
			mediaId: cropOnlyMediaId,
			state: "registered",
			x: 0,
			label: "Registered crop",
			vector: unitVector(0.9, 0.1),
		});
		candidateCropId = await insertCrop({
			mediaId: cropOnlyMediaId,
			state: "candidate",
			x: 0.5,
			label: "Candidate crop",
			vector: unitVector(1, 0),
		});
		closerCropId = await insertCrop({
			mediaId: fullAndCloserCropMediaId,
			state: "registered",
			x: 0,
			label: "Closer crop",
			vector: unitVector(0.95, 0.05),
		});
		crossSourceCropId = await insertCrop({
			mediaId: crossSourceMediaId,
			state: "registered",
			x: 0,
			label: "Cross-source crop",
			vector: unitVector(0.5, 0.5),
		});

		await db.insert(ccipEmbeddings).values([
			{
				regionId: anchorFullRegion.id,
				embedding: unitVector(1, 0),
				model: CCIP_MODEL,
				embeddingVersion: CCIP_EMBEDDING_VERSION,
				mediaModifiedAt: modifiedAt,
				extractedAt,
			},
			{
				regionId: farFullRegionId,
				embedding: unitVector(0, 1),
				model: CCIP_MODEL,
				embeddingVersion: CCIP_EMBEDDING_VERSION,
				mediaModifiedAt: modifiedAt,
				extractedAt,
			},
			{
				regionId: crossSourceFullRegionId,
				embedding: unitVector(0.85, 0.15),
				model: CCIP_MODEL,
				embeddingVersion: CCIP_EMBEDDING_VERSION,
				mediaModifiedAt: modifiedAt,
				extractedAt,
			},
		]);

		await db.insert(imageEmbeddings).values([
			{
				mediaId: anchorMediaId,
				embedding: unitVector(1, 0),
				model: EMBEDDING_GEMMA_MODEL,
				version: EMBEDDING_GEMMA_VERSION,
				mediaModifiedAt: modifiedAt,
			},
			{
				mediaId: fullAndCloserCropMediaId,
				embedding: unitVector(0, 1),
				model: EMBEDDING_GEMMA_MODEL,
				version: EMBEDDING_GEMMA_VERSION,
				mediaModifiedAt: modifiedAt,
			},
			{
				mediaId: crossSourceMediaId,
				embedding: unitVector(0.85, 0.15),
				model: EMBEDDING_GEMMA_MODEL,
				version: EMBEDDING_GEMMA_VERSION,
				mediaModifiedAt: modifiedAt,
			},
		]);
	});

	afterAll(async () => {
		if (root) await rm(root, { recursive: true, force: true });
	});

	it("searches both full media and registered crops from a media anchor with CCIP", async () => {
		const service = new CcipVectorService({
			mediaRepository: MediaRepository,
			sourceRepository: DrizzleSourceRepository,
			taggingService: {
				isServiceAvailable: vi.fn(),
				getTags: vi.fn(),
				getTagsForMedia: vi.fn(),
				getCcipFeature: vi.fn(),
				getCcipFeatureForMedia: vi.fn(),
				getCcipDifference: vi.fn(),
				getCcipDistances: vi.fn(),
			},
			vectorStore: new PostgresCcipVectorStore(db),
		});

		const all = await service.searchSimilar(
			anchorMediaId,
			20,
			undefined,
			20,
			0,
			"all",
		);
		expect(all.media.map((item) => item.id)).toEqual([
			fullAndCloserCropMediaId,
			cropOnlyMediaId,
			crossSourceMediaId,
		]);
		expect(all.scores).toEqual([
			expect.objectContaining({
				mediaId: fullAndCloserCropMediaId,
				matchedRegionId: closerCropId,
				matchedKind: "manual",
			}),
			expect.objectContaining({
				mediaId: cropOnlyMediaId,
				matchedRegionId: registeredCropId,
				matchedKind: "manual",
			}),
			expect.objectContaining({
				mediaId: crossSourceMediaId,
				matchedRegionId: null,
				matchedKind: "full",
			}),
		]);
		expect(all.scores.some((s) => s.matchedRegionId === candidateCropId)).toBe(
			false,
		);

		const mediaOnly = await service.searchSimilar(
			anchorMediaId,
			20,
			undefined,
			20,
			0,
			"media",
		);
		expect(mediaOnly.media.map((item) => item.id)).toEqual([
			crossSourceMediaId,
			fullAndCloserCropMediaId,
		]);
		expect(mediaOnly.scores.every((s) => s.matchedKind === "full")).toBe(true);

		const cropOnly = await service.searchSimilar(
			anchorMediaId,
			20,
			sourceA,
			20,
			0,
			"crop",
		);
		expect(cropOnly.media.map((item) => item.id)).toEqual([
			fullAndCloserCropMediaId,
			cropOnlyMediaId,
		]);
		expect(cropOnly.scores.every((s) => s.matchedKind === "manual")).toBe(true);
	});

	it("searches both full media and registered crops from a media anchor with EmbeddingGemma 2", async () => {
		const service = new EmbeddingSearchService({
			mediaRepository: MediaRepository,
			sourceRepository: DrizzleSourceRepository,
			encoder: {
				encodeImage: vi.fn(),
				encodeText: vi.fn(),
			},
			store: new PostgresEmbeddingStore(db),
			resolveVideoThumbnail: vi.fn(),
		});

		const all = await service.searchSimilar(
			anchorMediaId,
			20,
			undefined,
			20,
			0,
			"all",
		);
		expect(all.media.map((item) => item.id)).toEqual([
			fullAndCloserCropMediaId,
			cropOnlyMediaId,
			crossSourceMediaId,
		]);
		expect(all.scores[0]).toMatchObject({
			mediaId: fullAndCloserCropMediaId,
			matchedRegionId: closerCropId,
			matchedKind: "manual",
		});
		expect(all.scores[2]).toMatchObject({
			mediaId: crossSourceMediaId,
			matchedRegionId: null,
			matchedKind: "full",
		});

		const mediaOnly = await service.searchSimilar(
			anchorMediaId,
			20,
			undefined,
			20,
			0,
			"media",
		);
		expect(mediaOnly.media.map((item) => item.id)).toEqual([
			crossSourceMediaId,
			fullAndCloserCropMediaId,
		]);

		const cropOnly = await service.searchSimilar(
			anchorMediaId,
			20,
			sourceA,
			20,
			0,
			"crop",
		);
		expect(cropOnly.media.map((item) => item.id)).toEqual([
			fullAndCloserCropMediaId,
			cropOnlyMediaId,
		]);
	});

	it("searches regions and full media from a region anchor across models, scopes, and sources", async () => {
		const ccipAll = await call(aiRouter.similarRegions, {
			mediaId: anchorMediaId,
			id: anchorRegionId,
			revision: 1,
			topK: 10,
			model: "ccip",
			scope: "all",
			allSources: true,
		});
		expect(ccipAll.status).toBe("ready");
		expect(ccipAll.scope).toBe("all");
		expect(ccipAll.model).toBe("ccip");
		expect(ccipAll.policy?.version).toBe("all-ccip-v1");
		expect(ccipAll.matches).toEqual([
			expect.objectContaining({
				id: closerCropId,
				mediaId: fullAndCloserCropMediaId,
				kind: "manual",
			}),
			expect.objectContaining({
				id: registeredCropId,
				mediaId: cropOnlyMediaId,
				kind: "manual",
			}),
			expect.objectContaining({
				id: crossSourceFullRegionId,
				mediaId: crossSourceMediaId,
				mediaSourceId: sourceB,
				kind: "full",
				box: null,
				label: "cross-source.png",
			}),
		]);

		const gemmaAll = await call(aiRouter.similarRegions, {
			mediaId: anchorMediaId,
			id: anchorRegionId,
			revision: 1,
			topK: 10,
			model: "embeddinggemma2",
			scope: "all",
			allSources: true,
		});
		expect(gemmaAll.status).toBe("ready");
		expect(gemmaAll.model).toBe("embeddinggemma2");
		expect(gemmaAll.policy?.version).toBe("all-gemma2-v1");
		expect(
			gemmaAll.matches.map((match) => [match.mediaId, match.kind]),
		).toEqual([
			[fullAndCloserCropMediaId, "manual"],
			[cropOnlyMediaId, "manual"],
			[crossSourceMediaId, "full"],
		]);

		const gemmaMediaSameSource = await call(aiRouter.similarRegions, {
			mediaId: anchorMediaId,
			id: anchorRegionId,
			revision: 1,
			topK: 10,
			model: "embeddinggemma2",
			scope: "media",
			allSources: false,
		});
		expect(gemmaMediaSameSource.matches).toEqual([
			expect.objectContaining({
				mediaId: fullAndCloserCropMediaId,
				kind: "full",
				box: null,
				label: "both-full-and-crop.png",
			}),
		]);

		const gemmaCropAllSources = await call(aiRouter.similarRegions, {
			mediaId: anchorMediaId,
			id: anchorRegionId,
			revision: 1,
			topK: 10,
			model: "embeddinggemma2",
			scope: "crop",
			allSources: true,
		});
		expect(gemmaCropAllSources.matches.map((match) => match.id)).toEqual([
			closerCropId,
			registeredCropId,
			crossSourceCropId,
		]);
	});

	it("keeps text search restricted to full media, filters archived/deleted items, and returns video mediaType", async () => {
		const ccipService = new CcipVectorService({
			mediaRepository: MediaRepository,
			sourceRepository: DrizzleSourceRepository,
			taggingService: {
				isServiceAvailable: vi.fn(),
				getTags: vi.fn(),
				getTagsForMedia: vi.fn(),
				getCcipFeature: vi.fn(),
				getCcipFeatureForMedia: vi.fn(),
				getCcipDifference: vi.fn(),
				getCcipDistances: vi.fn(),
			},
			vectorStore: new PostgresCcipVectorStore(db),
		});
		const embeddingService = new EmbeddingSearchService({
			mediaRepository: MediaRepository,
			sourceRepository: DrizzleSourceRepository,
			encoder: {
				encodeImage: vi.fn(),
				encodeText: vi.fn().mockResolvedValue(unitVector(0.95, 0.05)),
			},
			store: new PostgresEmbeddingStore(db),
			resolveVideoThumbnail: vi.fn(),
		});

		const textResult = await embeddingService.searchText({
			text: "character query",
			topK: 10,
			limit: 10,
			offset: 0,
		});
		expect(textResult.media.map((item) => item.id)).toEqual([
			anchorMediaId,
			crossSourceMediaId,
			fullAndCloserCropMediaId,
		]);
		expect(textResult.media.some((item) => item.id === cropOnlyMediaId)).toBe(
			false,
		);

		const videoId = crypto.randomUUID();
		await db.insert(medias).values({
			id: videoId,
			mediaSourceId: sourceA,
			fileName: "clip.mp4",
			filePath: "clip.mp4",
			mediaType: "video",
			width: 64,
			height: 64,
			modifiedAt,
		});
		const [videoFullRegion] = await db
			.insert(mediaRegions)
			.values({
				mediaId: videoId,
				kind: "full",
				sourceModifiedAt: modifiedAt,
			})
			.returning();
		if (!videoFullRegion) throw new Error("Expected full region for video");
		await db.insert(ccipEmbeddings).values({
			regionId: videoFullRegion.id,
			embedding: unitVector(0.99, 0.01),
			model: CCIP_MODEL,
			embeddingVersion: CCIP_EMBEDDING_VERSION,
			mediaModifiedAt: modifiedAt,
			extractedAt,
		});
		await db.insert(imageEmbeddings).values({
			mediaId: videoId,
			embedding: unitVector(0.99, 0.01),
			model: EMBEDDING_GEMMA_MODEL,
			version: EMBEDDING_GEMMA_VERSION,
			mediaModifiedAt: modifiedAt,
		});

		try {
			const videoRegions = await call(aiRouter.similarRegions, {
				mediaId: anchorMediaId,
				id: anchorRegionId,
				revision: 1,
				topK: 10,
				model: "ccip",
				scope: "media",
				allSources: false,
			});
			expect(videoRegions.matches[0]).toMatchObject({
				mediaId: videoId,
				mediaType: "video",
				kind: "full",
				box: null,
				label: "clip.mp4",
			});

			await db
				.update(medias)
				.set({ status: "archived" })
				.where(eq(medias.id, cropOnlyMediaId));
			await db
				.update(medias)
				.set({ status: "deleted" })
				.where(eq(medias.id, videoId));

			const ccipActive = await ccipService.searchSimilar(
				anchorMediaId,
				20,
				undefined,
				20,
				0,
				"all",
			);
			expect(ccipActive.media.map((m) => m.id)).toEqual([
				fullAndCloserCropMediaId,
				crossSourceMediaId,
			]);
			expect(ccipActive.total).toBe(2);

			const gemmaActive = await embeddingService.searchSimilar(
				anchorMediaId,
				20,
				undefined,
				20,
				0,
				"all",
			);
			expect(gemmaActive.media.map((m) => m.id)).toEqual([
				fullAndCloserCropMediaId,
				crossSourceMediaId,
			]);
			expect(gemmaActive.total).toBe(2);

			const regionActive = await call(aiRouter.similarRegions, {
				mediaId: anchorMediaId,
				id: anchorRegionId,
				revision: 1,
				topK: 10,
				model: "ccip",
				scope: "all",
				allSources: true,
			});
			expect(regionActive.matches.map((m) => m.mediaId)).toEqual([
				fullAndCloserCropMediaId,
				crossSourceMediaId,
			]);
		} finally {
			await db
				.update(medias)
				.set({ status: "active" })
				.where(eq(medias.id, cropOnlyMediaId));
			await db.delete(medias).where(eq(medias.id, videoId));
		}
	});

	it("excludes stale crop vectors on geometry change or AI config change in both search directions", async () => {
		const ccipService = new CcipVectorService({
			mediaRepository: MediaRepository,
			sourceRepository: DrizzleSourceRepository,
			taggingService: {
				isServiceAvailable: vi.fn(),
				getTags: vi.fn(),
				getTagsForMedia: vi.fn(),
				getCcipFeature: vi.fn(),
				getCcipFeatureForMedia: vi.fn(),
				getCcipDifference: vi.fn(),
				getCcipDistances: vi.fn(),
			},
			vectorStore: new PostgresCcipVectorStore(db),
		});
		const embeddingService = new EmbeddingSearchService({
			mediaRepository: MediaRepository,
			sourceRepository: DrizzleSourceRepository,
			encoder: {
				encodeImage: vi.fn(),
				encodeText: vi.fn(),
			},
			store: new PostgresEmbeddingStore(db),
			resolveVideoThumbnail: vi.fn(),
		});

		const [originalCrop] = await db
			.select({ width: mediaRegions.width })
			.from(mediaRegions)
			.where(eq(mediaRegions.id, closerCropId));
		if (!originalCrop || originalCrop.width === null) {
			throw new Error("Missing closerCrop width");
		}
		try {
			await db
				.update(mediaRegions)
				.set({ width: 0.25 })
				.where(eq(mediaRegions.id, closerCropId));

			const ccipAfterGeometry = await ccipService.searchSimilar(
				anchorMediaId,
				20,
				undefined,
				20,
				0,
				"crop",
			);
			expect(ccipAfterGeometry.media.map((m) => m.id)).toEqual([
				cropOnlyMediaId,
				crossSourceMediaId,
			]);

			const gemmaAfterGeometry = await embeddingService.searchSimilar(
				anchorMediaId,
				20,
				undefined,
				20,
				0,
				"crop",
			);
			expect(gemmaAfterGeometry.media.map((m) => m.id)).toEqual([
				cropOnlyMediaId,
				crossSourceMediaId,
			]);

			await db
				.update(mediaRegions)
				.set({ width: originalCrop.width })
				.where(eq(mediaRegions.id, closerCropId));

			activeConfig = {
				...defaultAppConfig,
				ai: {
					...defaultAppConfig.ai,
					baseUrl: "http://changed-ai-host.invalid:8080",
				},
			};

			const ccipAfterConfig = await ccipService.searchSimilar(
				anchorMediaId,
				20,
				undefined,
				20,
				0,
				"crop",
			);
			expect(ccipAfterConfig.media).toEqual([]);

			const gemmaAfterConfig = await embeddingService.searchSimilar(
				anchorMediaId,
				20,
				undefined,
				20,
				0,
				"crop",
			);
			expect(gemmaAfterConfig.media).toEqual([]);

			const regionAfterConfig = await call(aiRouter.similarRegions, {
				mediaId: anchorMediaId,
				id: anchorRegionId,
				revision: 1,
				topK: 10,
				model: "ccip",
				scope: "all",
				allSources: true,
			});
			expect(regionAfterConfig.status).toBe("unavailable");
		} finally {
			activeConfig = defaultAppConfig;
			await db
				.update(mediaRegions)
				.set({ width: originalCrop.width })
				.where(eq(mediaRegions.id, closerCropId));
		}
	});

	it("supports region-anchor search via searchSimilarByVector for both CCIP and EmbeddingGemma 2", async () => {
		const ccipAnchor = await readCurrentRegionAnchorVector(
			anchorRegionId,
			"ccip",
			anchorMediaId,
		);
		expect(ccipAnchor.anchorMediaId).toBe(anchorMediaId);
		const ccipService = new CcipVectorService({
			mediaRepository: MediaRepository,
			sourceRepository: DrizzleSourceRepository,
			taggingService: {
				getCcipFeatureForMedia: async () => ({ feature: [] }),
			} as never,
			vectorStore: new PostgresCcipVectorStore(db),
		});
		const ccipResult = await ccipService.searchSimilarByVector(
			ccipAnchor.vector,
			ccipAnchor.anchorMediaId,
			20,
			undefined,
			20,
			0,
			"all",
		);
		expect(ccipResult.media.map((m) => m.id)).toEqual([
			fullAndCloserCropMediaId,
			cropOnlyMediaId,
			crossSourceMediaId,
		]);
		expect(
			ccipResult.scores.find((s) => s.mediaId === cropOnlyMediaId)
				?.matchedRegionId,
		).toBe(registeredCropId);

		const gemmaAnchor = await readCurrentRegionAnchorVector(
			anchorRegionId,
			"embeddinggemma2",
			anchorMediaId,
		);
		expect(gemmaAnchor.anchorMediaId).toBe(anchorMediaId);
		const embeddingService = new EmbeddingSearchService({
			mediaRepository: MediaRepository,
			sourceRepository: DrizzleSourceRepository,
			encoder: {
				encodeImage: async () => [],
				encodeText: async () => [],
			},
			store: new PostgresEmbeddingStore(db),
			resolveVideoThumbnail: async () => "",
		});
		const gemmaResult = await embeddingService.searchSimilarByVector(
			gemmaAnchor.vector,
			gemmaAnchor.anchorMediaId,
			20,
			undefined,
			20,
			0,
			"crop",
		);
		expect(gemmaResult.media.map((m) => m.id)).toEqual([
			fullAndCloserCropMediaId,
			cropOnlyMediaId,
			crossSourceMediaId,
		]);
		expect(
			gemmaResult.scores.find((s) => s.mediaId === fullAndCloserCropMediaId)
				?.matchedRegionId,
		).toBe(closerCropId);

		await expect(
			readCurrentRegionAnchorVector(candidateCropId, "ccip"),
		).rejects.toThrow("missing or stale");
		await expect(
			readCurrentRegionAnchorVector(anchorRegionId, "ccip", cropOnlyMediaId),
		).rejects.toThrow("missing or stale");
	});

	it("matches registered region tags, characters, and IPs in ordinary MediaRepository.search while excluding candidate and rejected links", async () => {
		const suffix = crypto.randomUUID().slice(0, 8);
		const [regionTag] = await db
			.insert(tags)
			.values({ name: `region-tag-${suffix}` })
			.returning();
		const [candidateTag] = await db
			.insert(tags)
			.values({ name: `candidate-tag-${suffix}` })
			.returning();
		const [rejectedTag] = await db
			.insert(tags)
			.values({ name: `rejected-tag-${suffix}` })
			.returning();
		const [regionCharacter] = await db
			.insert(characters)
			.values({ name: `region-char-${suffix}` })
			.returning();
		const [regionIp] = await db
			.insert(ips)
			.values({ name: `region-ip-${suffix}` })
			.returning();
		if (
			!regionTag ||
			!candidateTag ||
			!rejectedTag ||
			!regionCharacter ||
			!regionIp
		) {
			throw new Error("Expected region search master rows");
		}
		await db.insert(regionLinks).values([
			{
				regionId: registeredCropId,
				tagId: regionTag.id,
				origin: "manual",
			},
			{
				regionId: candidateCropId,
				tagId: candidateTag.id,
				origin: "manual",
			},
			{
				regionId: registeredCropId,
				tagId: rejectedTag.id,
				origin: "rejected",
			},
			{
				regionId: registeredCropId,
				characterId: regionCharacter.id,
				origin: "ai",
			},
			{
				regionId: registeredCropId,
				ipId: regionIp.id,
				origin: "manual",
			},
		]);

		const tagHit = await MediaRepository.search(sourceA, {
			condition: {
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "tag",
						operator: "equals",
						value: regionTag.name,
					},
				],
			},
			order: "desc",
			limit: 20,
			offset: 0,
		});
		expect(tagHit.media.map((m) => m.id)).toEqual([cropOnlyMediaId]);

		const charHit = await MediaRepository.search(sourceA, {
			condition: {
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "character",
						operator: "equals",
						value: regionCharacter.name,
					},
				],
			},
			order: "desc",
			limit: 20,
			offset: 0,
		});
		expect(charHit.media.map((m) => m.id)).toEqual([cropOnlyMediaId]);

		const ipHit = await MediaRepository.search(sourceA, {
			condition: {
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "ip",
						operator: "equals",
						value: regionIp.name,
					},
				],
			},
			order: "desc",
			limit: 20,
			offset: 0,
		});
		expect(ipHit.media.map((m) => m.id)).toEqual([cropOnlyMediaId]);

		const candidateMiss = await MediaRepository.search(sourceA, {
			condition: {
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "tag",
						operator: "equals",
						value: candidateTag.name,
					},
				],
			},
			order: "desc",
			limit: 20,
			offset: 0,
		});
		expect(candidateMiss.media).toEqual([]);

		const rejectedMiss = await MediaRepository.search(sourceA, {
			condition: {
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "tag",
						operator: "equals",
						value: rejectedTag.name,
					},
				],
			},
			order: "desc",
			limit: 20,
			offset: 0,
		});
		expect(rejectedMiss.media).toEqual([]);

		const excludedByNegate = await MediaRepository.search(sourceA, {
			condition: {
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "tag",
						operator: "equals",
						value: regionTag.name,
						negate: true,
					},
				],
			},
			order: "desc",
			limit: 20,
			offset: 0,
		});
		expect(excludedByNegate.media.map((m) => m.id)).not.toContain(
			cropOnlyMediaId,
		);
		expect(excludedByNegate.media.map((m) => m.id)).toContain(anchorMediaId);
	});
});
