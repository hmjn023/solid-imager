import {
	type IMediaProcessingService,
	createMediaProcessingService,
} from "@solid-imager/application/media-processing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock Repositories
const mockMediaRepo = {
	findById: vi.fn(),
	update: vi.fn(),
	addUrls: vi.fn(),
	upsertGenerationInfo: vi.fn(),
};
const mockTagRepo = {
	addTagsToMedia: vi.fn(),
};
const mockAuthorRepo = {
	create: vi.fn(),
	addMedia: vi.fn(),
	findByName: vi.fn(),
	findOrCreateBulk: vi.fn(),
	addMediaBulk: vi.fn(),
};
const mockCharacterRepo = {
	create: vi.fn(),
	addToMedia: vi.fn(),
	findByName: vi.fn(),
	findById: vi.fn(),
	update: vi.fn(),
	findByNames: vi.fn(),
	findOrCreateBulk: vi.fn(),
	updateIpsBulk: vi.fn(),
	addToMediaBulk: vi.fn(),
};
const _mockCharacterService = {
	findByName: vi.fn(),
	createCharacter: vi.fn(),
	updateCharacter: vi.fn(),
	addCharacterToMedia: vi.fn(),
	linkCharacterIps: vi.fn(),
	characterRepo: mockCharacterRepo,
};
const mockIpRepo = {
	create: vi.fn(),
	addMedia: vi.fn(),
	findByName: vi.fn(),
	findByNames: vi.fn(),
	findOrCreateBulk: vi.fn(),
	addMediaBulk: vi.fn(),
};
const mockProjectRepo = {
	create: vi.fn(),
	addMedia: vi.fn(),
	findByName: vi.fn(),
	findOrCreateBulk: vi.fn(),
	addMediaBulk: vi.fn(),
};
const mockJobRepo = {
	create: vi.fn(),
	createIfUnique: vi.fn(),
};

const _mockConfigService = {
	getConfig: vi.fn().mockReturnValue({
		jobs: {
			concurrency: 3,
			pollIntervalMs: 1000,
			enableAutoTagging: false,
		},
		media: {
			supportedExtensions: {
				image: [".jpg", ".jpeg", ".png", ".webp"],
				video: [".mp4", ".webm", ".mov"],
				audio: [".mp3", ".wav"],
			},
		},
	}),
	onChange: vi.fn(),
};

describe("MediaProcessingService", () => {
	let service: IMediaProcessingService;

	beforeEach(() => {
		service = createMediaProcessingService({
			transactionManager: { transaction: (work) => work(undefined) },
			sourceRepo: {} as any,
			mediaRepo: mockMediaRepo as any,
			tagRepo: mockTagRepo as any,
			authorRepo: mockAuthorRepo as any,
			characterRepo: mockCharacterRepo as any,
			ipRepo: mockIpRepo as any,
			projectRepo: mockProjectRepo as any,
			jobRepo: mockJobRepo as any,
			mediaStorage: {} as any,
			supportedExtensions: {
				image: [".jpg", ".jpeg", ".png", ".webp"],
				video: [".mp4", ".webm", ".mov"],
				audio: [".mp3", ".wav"],
			},
			publishSourceEvent: vi.fn() as any,
		});
	});

	afterEach(() => {
		vi.clearAllMocks();
	});

	describe("addContextMetadataToExistingMedia", () => {
		const mediaId = "test-media-id";

		it("should update description if provided", async () => {
			mockMediaRepo.findById.mockResolvedValue({ id: mediaId });

			await service.addContextMetadataToExistingMedia(mediaId, {
				description: "New Description",
			});

			expect(mockMediaRepo.update).toHaveBeenCalledWith(
				mediaId,
				{
					description: "New Description",
				},
				undefined,
			);
		});

		it("should register authors if provided", async () => {
			mockMediaRepo.findById.mockResolvedValue({ id: mediaId });
			mockAuthorRepo.findOrCreateBulk.mockResolvedValue([
				{ id: "author-id", name: "Author Name" },
			]);

			await service.addContextMetadataToExistingMedia(mediaId, {
				authors: [{ name: "Author Name", accountId: "acc-123" }],
			});

			expect(mockAuthorRepo.findOrCreateBulk).toHaveBeenCalledWith(
				[{ name: "Author Name", accountId: "acc-123" }],
				undefined,
			);
			expect(mockAuthorRepo.addMediaBulk).toHaveBeenCalledWith(
				mediaId,
				["author-id"],
				undefined,
			);
		});

		it("should register characters without emitting derived media_ips rows", async () => {
			const charId = "char-1";
			const ipId = "ip-1";
			const testConfidence = 0.9;
			mockMediaRepo.findById.mockResolvedValue({ id: mediaId });
			mockIpRepo.findByNames.mockResolvedValue([{ id: ipId, name: "IP Name" }]);

			// Steps in registerCharacters
			mockCharacterRepo.findByNames.mockResolvedValue([]);
			mockCharacterRepo.findOrCreateBulk.mockResolvedValue([
				{
					id: charId,
					name: "Char Name",
					ips: [{ id: ipId, name: "IP Name" }],
				},
			]);

			await service.addContextMetadataToExistingMedia(mediaId, {
				characters: [{ name: "Char Name", confidence: testConfidence }],
			});

			expect(mockCharacterRepo.findByNames).toHaveBeenCalledWith(
				["Char Name"],
				undefined,
			);
			expect(mockCharacterRepo.findOrCreateBulk).toHaveBeenCalledWith(
				[{ name: "Char Name", ipIds: [] }],
				"manual",
				undefined,
			);
			expect(mockCharacterRepo.addToMediaBulk).toHaveBeenCalledWith(
				mediaId,
				[{ id: charId, confidence: testConfidence, source: "manual" }],
				"manual",
				undefined,
			);
			expect(mockIpRepo.addMediaBulk).not.toHaveBeenCalled();
		});

		it("should not blindly link post-level IPs to characters without explicit linkedIps", async () => {
			const charName = "New Char";
			const ipName = "New IP";
			const ipId = "new-ip-id";
			const charId = "new-char-id";

			mockMediaRepo.findById.mockResolvedValue({ id: mediaId });

			// 1. IP registration
			mockIpRepo.findOrCreateBulk.mockResolvedValue([
				{ id: ipId, name: ipName },
			]);
			mockIpRepo.findByNames.mockResolvedValue([{ id: ipId, name: ipName }]);

			// 2. Character registration
			mockCharacterRepo.findByNames.mockResolvedValue([]);
			mockCharacterRepo.findOrCreateBulk.mockResolvedValue([
				{
					id: charId,
					name: charName,
					ips: [],
				},
			]);

			await service.addContextMetadataToExistingMedia(mediaId, {
				characters: [{ name: charName }],
				ips: [{ name: ipName }],
			});

			expect(mockIpRepo.findOrCreateBulk).toHaveBeenCalledWith(
				[ipName],
				"manual",
				undefined,
			);
			expect(mockIpRepo.addMediaBulk).toHaveBeenCalledWith(
				mediaId,
				[{ id: ipId, confidence: undefined, source: "manual" }],
				"manual",
				undefined,
			);
			expect(mockCharacterRepo.findOrCreateBulk).toHaveBeenCalledWith(
				[{ name: charName, ipIds: [] }],
				"manual",
				undefined,
			);
		});

		it("should link explicit linkedIps when provided on character data", async () => {
			const charName = "Linked Char";
			const ipName = "Explicit IP";
			const ipId = "explicit-ip-id";
			const charId = "linked-char-id";

			mockMediaRepo.findById.mockResolvedValue({ id: mediaId });
			mockIpRepo.findOrCreateBulk.mockResolvedValue([
				{ id: ipId, name: ipName },
			]);
			mockIpRepo.findByNames.mockResolvedValue([{ id: ipId, name: ipName }]);
			mockCharacterRepo.findByNames.mockResolvedValue([]);
			mockCharacterRepo.findOrCreateBulk.mockResolvedValue([
				{
					id: charId,
					name: charName,
					ips: [{ id: ipId, name: ipName }],
				},
			]);

			await service.addContextMetadataToExistingMedia(mediaId, {
				characters: [
					{ name: charName, linkedIps: [ipName], source: "danbooru" },
				],
				ips: [{ name: ipName, source: "danbooru" }],
			});

			expect(mockIpRepo.findOrCreateBulk).toHaveBeenCalledWith(
				[ipName],
				"danbooru",
				undefined,
			);
			expect(mockIpRepo.addMediaBulk).toHaveBeenCalledWith(
				mediaId,
				[{ id: ipId, confidence: undefined, source: "danbooru" }],
				"manual",
				undefined,
			);
			expect(mockCharacterRepo.findOrCreateBulk).toHaveBeenCalledWith(
				[{ name: charName, ipIds: [ipId] }],
				"danbooru",
				undefined,
			);
			expect(mockCharacterRepo.addToMediaBulk).toHaveBeenCalledWith(
				mediaId,
				[{ id: charId, confidence: 1, source: "danbooru" }],
				"manual",
				undefined,
			);
		});

		it("should preserve per-tag provenance and default omitted tag source to manual", async () => {
			mockMediaRepo.findById.mockResolvedValue({ id: mediaId });

			await service.addContextMetadataToExistingMedia(mediaId, {
				tags: [
					{ name: "blue_sky", type: "positive", source: "danbooru" },
					{ name: "original", type: "positive", source: "pixiv" },
					{ name: "hand_tag", type: "negative" },
				],
			});

			expect(mockTagRepo.addTagsToMedia).toHaveBeenCalledWith(
				mediaId,
				[
					{
						name: "blue_sky",
						type: "positive",
						confidence: undefined,
						source: "danbooru",
					},
					{
						name: "original",
						type: "positive",
						confidence: undefined,
						source: "pixiv",
					},
					{
						name: "hand_tag",
						type: "negative",
						confidence: undefined,
						source: "manual",
					},
				],
				"manual",
				undefined,
			);
		});

		it("should preserve Danbooru provenance during registerAndProcess for new media", async () => {
			const sourceId = "source-1";
			const newMediaId = "new-media-1";
			const ipId = "ip-danbooru";
			const charId = "char-danbooru";
			const mockSourceRepo = {
				findById: vi.fn().mockResolvedValue({
					id: sourceId,
					type: "local",
					connectionInfo: { path: "/library" },
				}),
			};
			const mockMediaStorage = {
				getFileMetadata: vi.fn().mockResolvedValue({
					width: 512,
					height: 512,
					size: 1234,
					createdAt: new Date("2026-01-01T00:00:00Z"),
					modifiedAt: new Date("2026-01-01T00:00:00Z"),
				}),
			};
			const registerService = createMediaProcessingService({
				transactionManager: { transaction: (work) => work(undefined) },
				sourceRepo: mockSourceRepo as any,
				mediaRepo: {
					...mockMediaRepo,
					create: vi.fn().mockResolvedValue({
						id: newMediaId,
						mediaSourceId: sourceId,
						filePath: "post.png",
					}),
				} as any,
				tagRepo: mockTagRepo as any,
				authorRepo: mockAuthorRepo as any,
				characterRepo: mockCharacterRepo as any,
				ipRepo: mockIpRepo as any,
				projectRepo: mockProjectRepo as any,
				jobRepo: {
					...mockJobRepo,
					requestMediaProcessing: vi.fn().mockResolvedValue(undefined),
				} as any,
				mediaStorage: mockMediaStorage as any,
				supportedExtensions: {
					image: [".jpg", ".jpeg", ".png", ".webp"],
					video: [".mp4", ".webm", ".mov"],
					audio: [".mp3", ".wav"],
				},
				publishSourceEvent: vi.fn() as any,
			});

			mockIpRepo.findOrCreateBulk.mockResolvedValue([
				{ id: ipId, name: "series_a" },
			]);
			mockCharacterRepo.findByNames.mockResolvedValue([]);
			mockCharacterRepo.findOrCreateBulk.mockResolvedValue([
				{ id: charId, name: "alice", ips: [] },
			]);

			await registerService.registerAndProcess(sourceId, "post.png", {
				tags: [{ name: "smile", type: "positive", source: "danbooru" }],
				ips: [{ name: "series_a", source: "danbooru" }],
				characters: [{ name: "alice", source: "danbooru" }],
			});

			expect(mockTagRepo.addTagsToMedia).toHaveBeenCalledWith(
				newMediaId,
				[
					{
						name: "smile",
						type: "positive",
						confidence: undefined,
						source: "danbooru",
					},
				],
				"manual",
				undefined,
			);
			expect(mockIpRepo.findOrCreateBulk).toHaveBeenCalledWith(
				["series_a"],
				"danbooru",
				undefined,
			);
			expect(mockIpRepo.addMediaBulk).toHaveBeenCalledWith(
				newMediaId,
				[{ id: ipId, confidence: undefined, source: "danbooru" }],
				"manual",
				undefined,
			);
			expect(mockCharacterRepo.findOrCreateBulk).toHaveBeenCalledWith(
				[{ name: "alice", ipIds: [] }],
				"danbooru",
				undefined,
			);
			expect(mockCharacterRepo.addToMediaBulk).toHaveBeenCalledWith(
				newMediaId,
				[{ id: charId, confidence: 1, source: "danbooru" }],
				"manual",
				undefined,
			);
		});

		it("should pass only explicit linkedIps when updating an existing character", async () => {
			mockMediaRepo.findById.mockResolvedValue({ id: mediaId });
			mockIpRepo.findByNames.mockResolvedValue([
				{ id: "ip-explicit", name: "Explicit IP" },
			]);
			mockCharacterRepo.findByNames.mockResolvedValue([
				{
					id: "char-existing",
					name: "Existing Char",
					ips: [{ id: "ip-unrelated", name: "Unrelated IP" }],
				},
			]);

			await service.addContextMetadataToExistingMedia(mediaId, {
				characters: [
					{
						name: "Existing Char",
						linkedIps: ["Explicit IP"],
						source: "danbooru",
					},
				],
			});

			expect(mockCharacterRepo.updateIpsBulk).toHaveBeenCalledWith(
				[{ id: "char-existing", ipIds: ["ip-explicit"] }],
				"danbooru",
				undefined,
			);
			expect(mockCharacterRepo.addToMediaBulk).toHaveBeenCalledWith(
				mediaId,
				[{ id: "char-existing", confidence: 1, source: "danbooru" }],
				"manual",
				undefined,
			);
		});

		it("should throw error if media not found", async () => {
			mockMediaRepo.findById.mockResolvedValue(null);

			await expect(
				service.addContextMetadataToExistingMedia(mediaId, {
					description: "desc",
				}),
			).rejects.toThrow("Media not found");
		});
	});
});
