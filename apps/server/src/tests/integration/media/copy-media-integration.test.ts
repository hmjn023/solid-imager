import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { regionSource } from "@solid-imager/backend/services/region-source";
import { regionDetectionKey } from "@solid-imager/db";
import { mediaRegions, regionLinks } from "@solid-imager/db/schema";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@solid-imager/backend/db";
import { activeRuns as jobs } from "@solid-imager/db";
import {
	authors,
	characterIps,
	characters,
	ips,
	mediaAuthors,
	mediaCharacters,
	mediaIps,
	mediaProjects,
	mediaSources,
	medias,
	projects,
} from "@solid-imager/db/schema";
import { DrizzleTransactionManager } from "@solid-imager/backend/db/transaction-manager";
import {
	AuthorRepository,
	DrizzleCharacterRepository,
	IpRepository,
	JobRepository,
	MediaRepository,
	ProjectRepository,
	DrizzleSourceRepository,
	TagRepository,
} from "@solid-imager/backend/db/repositories";
import { services } from "@solid-imager/backend/service-registry";
import { createCharacterService } from "@solid-imager/application/characters";
import { createMediaProcessingService } from "@solid-imager/application/media-processing";
import {
	MediaService,
	resetMediaService,
} from "@solid-imager/backend/services/media-service";

// Mocks
const mockStorageService = {
	copyFile: vi.fn().mockResolvedValue({
		filePath: "/new/path/file.png",
		fileName: "file.png",
		width: 800,
		height: 600,
		size: 1024,
	}),
	deleteFile: vi.fn().mockResolvedValue(undefined),
	moveFile: vi.fn(),
	listFiles: vi.fn(),
	getFileStats: vi.fn(),
	createDirectory: vi.fn(),
	deleteDirectory: vi.fn(),
	watch: vi.fn(),
};

const mockImageProcessor = {
	extractMetadata: vi.fn(),
	generateThumbnail: vi.fn(),
	getMetadata: vi.fn(),
};

const mockAiClient = {
	generateImage: vi.fn(),
	analyzeImage: vi.fn(),
};

describe("MediaService - Copy Media Integration", () => {
	const sourceSourceId = "dce7b2a1-93ba-4c49-b1eb-f25dafb12949";
	const targetSourceId = "dce7b2a1-93ba-4c49-b1eb-f25dafb12950";

	beforeEach(async () => {
		// Reset registry and register services
		services.reset();
		resetMediaService();
		services.registerMediaRepository(MediaRepository);
		services.registerSourceRepository(DrizzleSourceRepository);
		services.registerTagRepository(TagRepository);
		services.registerAuthorRepository(AuthorRepository);
		services.registerProjectRepository(ProjectRepository);
		services.registerCharacterRepository(DrizzleCharacterRepository);
		services.registerIpRepository(IpRepository);
		services.registerJobRepository(JobRepository);
		services.registerMediaStorage(mockStorageService as any);
		services.registerImageProcessor(mockImageProcessor as any);
		services.registerAiClient(mockAiClient as any);

		// Mock ConfigService
		const mockConfigService = {
			getConfig: vi.fn().mockReturnValue({
				jobs: {
					concurrency: 3,
					pollIntervalMs: 1000,
					enableAutoTagging: false,
				},
				ai: {
					baseUrl: "http://localhost:8000",
					timeoutMs: 30_000,
				},
				storage: {
					thumbnailDir: ".cache/thumbnails",
					thumbnailSize: 512,
					thumbnailQuality: 80,
				},
				media: {
					supportedExtensions: {
						image: [".jpg", ".jpeg", ".png", ".webp"],
						video: [".mp4", ".webm", ".mov"],
						audio: [".mp3", ".wav"],
					},
					tagExtraction: {
						comfyui: {
							positiveNodeTypes: ["CLIPTextEncode"],
							negativeKeywords: ["negative"],
							negativeTags: ["lowres"],
						},
					},
				},
				logging: {
					level: "info",
				},
			}),
		};
		services.registerConfigService(mockConfigService as any);

		services.registerCharacterService(
			createCharacterService(
				services.getCharacterRepository(),
				services.getIpRepository(),
				DrizzleTransactionManager,
			),
		);

		services.registerMediaProcessingService(
			createMediaProcessingService({
				transactionManager: DrizzleTransactionManager,
				sourceRepo: services.getSourceRepository(),
				mediaRepo: services.getMediaRepository(),
				tagRepo: services.getTagRepository(),
				authorRepo: services.getAuthorRepository(),
				characterRepo: services.getCharacterRepository(),
				ipRepo: services.getIpRepository(),
				projectRepo: services.getProjectRepository(),
				jobRepo: services.getJobRepository() as any,
				mediaStorage: {} as any,
				supportedExtensions: {
					image: [".jpg", ".jpeg", ".png", ".webp"],
					video: [".mp4", ".webm", ".mov"],
					audio: [".mp3", ".wav"],
				},
				publishSourceEvent: vi.fn() as any,
			}),
		);

		// Clean DB
		await db.delete(mediaProjects);
		await db.delete(mediaCharacters);
		await db.delete(mediaIps);
		await db.delete(mediaAuthors);
		await db.delete(medias);
		await db.delete(projects);
		await db.delete(characters);
		await db.delete(ips);
		await db.delete(authors);
		await db.delete(mediaSources);
		await db.delete(jobs);

		// Create Sources
		await db.insert(mediaSources).values([
			{
				id: sourceSourceId,
				name: "Source Source",
				type: "local",
				connectionInfo: { path: "/source" },
			},
			{
				id: targetSourceId,
				name: "Target Source",
				type: "local",
				connectionInfo: { path: "/target" },
			},
		]);
	});

	afterEach(() => {
		vi.clearAllMocks();
	});

	it("should copy media along with projects, characters, and ips", async () => {
		// 1. Prepare Source Data
		// Create Media
		const [sourceMedia] = await db
			.insert(medias)
			.values({
				mediaSourceId: sourceSourceId,
				filePath: "/source/file.png",
				fileName: "file.png",
				mediaType: "image",
				width: 800,
				height: 600,
				fileSize: 1024,
			})
			.returning();

		// Create Metadata Entities
		const [project] = await db
			.insert(projects)
			.values({ name: "Test Project" })
			.returning();
		const [ip] = await db.insert(ips).values({ name: "Test IP" }).returning();
		const [character] = await db
			.insert(characters)
			.values({ name: "Test Character" })
			.returning();
		await db
			.insert(characterIps)
			.values({ characterId: character.id, ipId: ip.id, source: "manual" });

		// Link Metadata to Source Media with explicit provenance and confidence
		await db
			.insert(mediaProjects)
			.values({ mediaId: sourceMedia.id, projectId: project.id });
		await db.insert(mediaIps).values({
			mediaId: sourceMedia.id,
			ipId: ip.id,
			source: "danbooru",
			confidence: 0.75,
		});
		await db.insert(mediaCharacters).values({
			mediaId: sourceMedia.id,
			characterId: character.id,
			source: "AI",
			confidence: 0.6,
		});

		// 2. Execute Copy
		const result = await MediaService.copyMedia(sourceMedia.id, targetSourceId);

		// 3. Verify Result
		expect(result.success).toBe(true);
		const newMediaId = result.media.id;
		expect(newMediaId).not.toBe(sourceMedia.id);

		// Check Projects
		const linkedProjects = await db
			.select()
			.from(mediaProjects)
			.where(eq(mediaProjects.mediaId, newMediaId));
		expect(linkedProjects).toHaveLength(1);
		expect(linkedProjects[0].projectId).toBe(project.id);

		// Check IPs preserve source and confidence
		const linkedIps = await db
			.select()
			.from(mediaIps)
			.where(eq(mediaIps.mediaId, newMediaId));
		expect(linkedIps).toHaveLength(1);
		expect(linkedIps[0].ipId).toBe(ip.id);
		expect(linkedIps[0].source).toBe("danbooru");
		expect(linkedIps[0].confidence).toBeCloseTo(0.75, 5);

		// Check Characters preserve source and confidence
		const linkedCharacters = await db
			.select()
			.from(mediaCharacters)
			.where(eq(mediaCharacters.mediaId, newMediaId));
		expect(linkedCharacters).toHaveLength(1);
		expect(linkedCharacters[0].characterId).toBe(character.id);
		expect(linkedCharacters[0].source).toBe("AI");
		expect(linkedCharacters[0].confidence).toBeCloseTo(0.6, 5);
	});

	it.each(["copyMedia", "moveMedia"] as const)(
		"preserves region decisions and stale status on %s",
		async (action) => {
			const root = await mkdtemp(join(tmpdir(), "transfer-regions-"));
			try {
				await db.update(mediaSources).set({ connectionInfo: { path: root } });
				await sharp({
					create: { width: 16, height: 16, channels: 3, background: "red" },
				})
					.png()
					.toFile(join(root, "input.png"));
				await copyFile(join(root, "input.png"), join(root, "output.png"));
				mockStorageService.copyFile.mockResolvedValueOnce({
					fileName: "output.png",
					filePath: "output.png",
					width: 16,
					height: 16,
					size: 1024,
				});
				const [image] = await db
					.insert(medias)
					.values({
						mediaSourceId: sourceSourceId,
						fileName: "input.png",
						filePath: "input.png",
						mediaType: "image",
						width: 16,
						height: 16,
					})
					.returning();
				const source = await regionSource(image.id);
				const box = { x: 0, y: 0, width: 0.5, height: 1 };
				const base = {
					mediaId: image.id,
					sourceWidth: 16,
					sourceHeight: 16,
					sourceModifiedAt: source.modifiedAt,
					...box,
				};
				const [manual] = await db
					.insert(mediaRegions)
					.values([
						{
							...base,
							kind: "manual",
							state: "registered",
							label: "keep",
							favorite: true,
							rating: 4,
							sourceRevision: source.revision,
						},
						{
							...base,
							kind: "manual",
							label: "stale",
							sourceRevision: "obsolete",
						},
						{
							...base,
							kind: "person",
							state: "excluded",
							detector: "detector",
							detectorVersion: "v1",
							sourceRevision: source.revision,
							detectionKey: regionDetectionKey(source, "detector", "v1", box),
						},
					])
					.returning();
				const [first, second] = await db
					.insert(characters)
					.values([{ name: "Manual" }, { name: "Rejected" }])
					.returning();
				await db.insert(regionLinks).values([
					{ regionId: manual.id, characterId: first.id, origin: "manual" },
					{ regionId: manual.id, characterId: second.id, origin: "rejected" },
				]);
				const { media } = await MediaService[action](image.id, targetSourceId);
				const target = await regionSource(media.id);
				const rows = await db
					.select()
					.from(mediaRegions)
					.where(eq(mediaRegions.mediaId, media.id));
				const copied = rows.find((r) => r.label === "keep");
				expect(copied).toMatchObject({
					...box,
					state: "registered",
					favorite: true,
					rating: 4,
					sourceRevision: target.revision,
				});
				if (!copied) throw new Error("Missing manual region");
				expect(copied.id).not.toBe(manual.id);
				expect(
					rows.find((r) => r.label === "stale")?.sourceRevision,
				).toBeNull();
				expect(rows.find((r) => r.state === "excluded")?.detectionKey).toBe(
					regionDetectionKey(target, "detector", "v1", box),
				);
				const links = await db
					.select()
					.from(regionLinks)
					.where(eq(regionLinks.regionId, copied.id));
				expect(links).toEqual(
					expect.arrayContaining([
						expect.objectContaining({
							characterId: first.id,
							origin: "manual",
						}),
						expect.objectContaining({
							characterId: second.id,
							origin: "rejected",
						}),
					]),
				);
				expect(
					await db
						.select()
						.from(mediaRegions)
						.where(eq(mediaRegions.mediaId, image.id)),
				).toHaveLength(action === "moveMedia" ? 0 : 3);
			} finally {
				await rm(root, { recursive: true, force: true });
			}
		},
	);

	it("should move media along with projects, characters, and ips", async () => {
		// 1. Prepare Source Data
		// Create Media
		const [sourceMedia] = await db
			.insert(medias)
			.values({
				mediaSourceId: sourceSourceId,
				filePath: "/source/file-move.png",
				fileName: "file-move.png",
				mediaType: "image",
				width: 800,
				height: 600,
				fileSize: 1024,
			})
			.returning();

		// Create Metadata Entities
		const [project] = await db
			.insert(projects)
			.values({ name: "Move Project" })
			.returning();
		const [ip] = await db.insert(ips).values({ name: "Move IP" }).returning();
		const [character] = await db
			.insert(characters)
			.values({ name: "Move Character" })
			.returning();
		await db
			.insert(characterIps)
			.values({ characterId: character.id, ipId: ip.id, source: "manual" });

		// Link Metadata to Source Media
		await db
			.insert(mediaProjects)
			.values({ mediaId: sourceMedia.id, projectId: project.id });
		await db.insert(mediaIps).values({ mediaId: sourceMedia.id, ipId: ip.id });
		await db
			.insert(mediaCharacters)
			.values({ mediaId: sourceMedia.id, characterId: character.id });

		// 2. Execute Move
		const result = await MediaService.moveMedia(sourceMedia.id, targetSourceId);

		// 3. Verify Result
		expect(result.success).toBe(true);
		const newMediaId = result.media.id;
		expect(newMediaId).not.toBe(sourceMedia.id);

		// Check Projects
		const linkedProjects = await db
			.select()
			.from(mediaProjects)
			.where(eq(mediaProjects.mediaId, newMediaId));
		expect(linkedProjects).toHaveLength(1);
		expect(linkedProjects[0].projectId).toBe(project.id);

		// Check IPs
		const linkedIps = await db
			.select()
			.from(mediaIps)
			.where(eq(mediaIps.mediaId, newMediaId));
		expect(linkedIps).toHaveLength(1);
		expect(linkedIps[0].ipId).toBe(ip.id);

		// Check Characters
		const linkedCharacters = await db
			.select()
			.from(mediaCharacters)
			.where(eq(mediaCharacters.mediaId, newMediaId));
		expect(linkedCharacters).toHaveLength(1);
		expect(linkedCharacters[0].characterId).toBe(character.id);

		// 4. Verify Source Media Deletion
		const oldMedia = await MediaRepository.findById(sourceMedia.id);
		expect(oldMedia).toBeNull();
	});
});
