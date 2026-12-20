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
const generateThumbnail = vi.fn();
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
			imageProcessor: {} as any,
			mediaStorage: {} as any,
			enableAutoTagging: false,
			supportedExtensions: {
				image: [".jpg", ".jpeg", ".png", ".webp"],
				video: [".mp4", ".webm", ".mov"],
				audio: [".mp3", ".wav"],
			},
			generateThumbnail,
			publishSourceEvent: vi.fn() as any,
		});
	});

	afterEach(() => {
		vi.clearAllMocks();
	});

	describe("automatic visual inference", () => {
		const mediaId = "11111111-1111-4111-8111-111111111111";
		const mediaSourceId = "22222222-2222-4222-8222-222222222222";
		const job = {
			id: "33333333-3333-4333-8333-333333333333",
			type: "processMedia",
			mediaSourceId,
			status: "in_progress" as const,
			payload: { mediaId, sourcePath: "/tmp/media" },
			result: null,
			error: null,
			parentId: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		};

		it.each(["image", "video"])(
			"queues tagging and both vectors for %s media",
			async (mediaType) => {
				service.updateConfig({
					enableAutoTagging: true,
					enableAutoCcipExtraction: true,
					enableAutoEmbeddingExtraction: true,
				});
				mockMediaRepo.findById.mockResolvedValue({
					id: mediaId,
					mediaSourceId,
					filePath: "clip.mp4",
					mediaType,
				});
				await service.executeProcessMediaJob(job);
				expect(mockJobRepo.create).toHaveBeenCalledWith({
					type: "auto_tagging",
					mediaSourceId,
					payload: { mediaId },
				});
				expect(mockJobRepo.createIfUnique).toHaveBeenCalledWith({
					type: "extract_embedding_vector",
					mediaSourceId,
					payload: { mediaId },
				});
				expect(mockJobRepo.createIfUnique).toHaveBeenCalledWith({
					type: "extract_ccip_vector",
					mediaSourceId,
					payload: { mediaId },
				});
			},
		);

		it("skips video inference when thumbnail generation fails", async () => {
			service.updateConfig({
				enableAutoTagging: true,
				enableAutoEmbeddingExtraction: true,
				enableAutoCcipExtraction: true,
			});
			mockMediaRepo.findById.mockResolvedValue({
				id: mediaId,
				mediaSourceId,
				filePath: "clip.mp4",
				mediaType: "video",
			});
			generateThumbnail.mockRejectedValueOnce(new Error("Decode failed"));
			await service.executeProcessMediaJob(job);
			expect(mockJobRepo.create).not.toHaveBeenCalled();
			expect(mockJobRepo.createIfUnique).not.toHaveBeenCalled();
		});

		it("does not enqueue visual inference for audio or when automatic flags are disabled", async () => {
			mockMediaRepo.findById.mockResolvedValue({
				id: mediaId,
				mediaSourceId,
				filePath: "clip.mp4",
				mediaType: "video",
			});
			await service.executeProcessMediaJob(job);
			service.updateConfig({
				enableAutoTagging: true,
				enableAutoCcipExtraction: true,
				enableAutoEmbeddingExtraction: true,
			});
			mockMediaRepo.findById.mockResolvedValue({
				id: mediaId,
				mediaSourceId,
				filePath: "audio.mp3",
				mediaType: "audio",
			});
			await service.executeProcessMediaJob(job);
			expect(mockJobRepo.create).not.toHaveBeenCalled();
			expect(mockJobRepo.createIfUnique).not.toHaveBeenCalled();
		});

		it("preserves metadata skip behavior while allowing video vector extraction", async () => {
			service.updateConfig({
				enableAutoTagging: true,
				enableAutoCcipExtraction: true,
				enableAutoEmbeddingExtraction: true,
			});
			mockMediaRepo.findById.mockResolvedValue({
				id: mediaId,
				mediaSourceId,
				filePath: "clip.mp4",
				mediaType: "video",
			});
			await service.executeProcessMediaJob({
				...job,
				payload: { ...job.payload, skipMetadataExtraction: true },
			});
			expect(mockJobRepo.create).not.toHaveBeenCalled();
			expect(mockJobRepo.createIfUnique).toHaveBeenCalledTimes(2);
		});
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

		it("should register characters and auto-assign their IPs if provided", async () => {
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
				[{ id: charId, confidence: testConfidence }],
				"manual",
				undefined,
			);
			expect(mockIpRepo.addMediaBulk).toHaveBeenCalledWith(
				mediaId,
				[{ id: ipId }],
				"character_link",
				undefined,
			);
		});

		it("should link new character to new IP if both are in the same context", async () => {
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
					ips: [{ id: ipId, name: ipName }],
				},
			]);

			await service.addContextMetadataToExistingMedia(mediaId, {
				characters: [{ name: charName }],
				ips: [{ name: ipName }],
			});

			// Verify IP was created bulk
			expect(mockIpRepo.findOrCreateBulk).toHaveBeenCalledWith(
				[ipName],
				"manual",
				undefined,
			);

			// Verify Character was created bulk with IP ID
			expect(mockCharacterRepo.findOrCreateBulk).toHaveBeenCalledWith(
				[{ name: charName, ipIds: [ipId] }],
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
