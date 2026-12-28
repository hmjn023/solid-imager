import {
	createMediaService,
	type IMediaService,
	type MediaServiceDeps,
} from "@solid-imager/application/media";
import type { IMediaStorage, IImageProcessor } from "@solid-imager/core/ports";
import type {
	MediaDetails,
	MediaSearchRequestInput,
	UpdateMediaRequestInput,
} from "@solid-imager/core/media";
import type { IAuthorRepository } from "@solid-imager/core/authors";
import type { CharacterRepository } from "@solid-imager/core/characters";
import type { IIpRepository } from "@solid-imager/core/ips";
import type { RunServices } from "@solid-imager/core/jobs";
import type { IProjectRepository } from "@solid-imager/core/projects";
import type { SourceRepository } from "@solid-imager/core/sources";
import type { TagRepository } from "@solid-imager/core/tags";
import {
	beforeEach,
	describe,
	expect,
	expectTypeOf,
	it,
	type Mock,
	vi,
} from "vitest";
const MEDIA_NOT_FOUND_REGEX = /media.*not found/i;

describe("MediaService Unit Tests", () => {
	let mediaService: IMediaService;
	let mockMediaRepository: MediaServiceDeps["mediaRepository"];
	let mockSourceRepository: SourceRepository;
	let mockStorageService: IMediaStorage;
	let mockTagRepository: TagRepository;
	let mockImageProcessor: IImageProcessor;
	let mockAuthorRepository: IAuthorRepository;
	let mockProjectRepository: IProjectRepository;
	let mockCharacterRepository: CharacterRepository;
	let mockIpRepository: IIpRepository;
	let mockJobRepository: RunServices;
	const mediaContextProcessor = { addContextMetadataToExistingMedia: vi.fn() };

	beforeEach(() => {
		vi.resetAllMocks();
		mockJobRepository = {
			create: vi.fn(),
			enqueueMany: vi.fn(),
			createBatch: vi.fn(),
			finishAttempt: vi.fn(),
			retryFailedBatch: vi.fn(),
			finishBatch: vi.fn(),
			createIfUnique: vi.fn(),
			findById: vi.fn(),
			findPending: vi.fn(),
			peekPendingTypes: vi.fn(),
			claimPending: vi.fn(),
			renewLease: vi.fn().mockResolvedValue(true),
			requeueStaleInProgress: vi.fn(),
			requestCancellation: vi.fn(),
			isCancellationRequested: vi.fn(),
			setArtifact: vi.fn(),
			update: vi.fn(),
			setBatchTotal: vi.fn(),
			recordBatchChildOutcome: vi.fn(),
			incrementProgress: vi.fn(),
			incrementFailedCount: vi.fn(),
		};

		// Create mocks for all dependencies
		mockMediaRepository = {
			findById: vi.fn(),
			findByPath: vi.fn(),
			create: vi.fn(),
			upsert: vi.fn(),
			update: vi.fn(),
			delete: vi.fn(),
			search: vi.fn(),
			findAllBySourceId: vi.fn(),
			searchInDirectory: vi.fn(),
			getTags: vi.fn(),
			getGenerationInfo: vi.fn(),
			getAuthors: vi.fn(),
			getUrls: vi.fn(),
			addUrls: vi.fn(),
			upsertGenerationInfo: vi.fn(),
			getDetails: vi.fn(),
			globalSearch: vi.fn(),
			findDuplicates: vi.fn(),
		};

		mockSourceRepository = {
			findById: vi.fn(),
		} as unknown as SourceRepository;

		mockStorageService = {
			getFileStats: vi.fn(),
			saveFile: vi.fn(),
			getFile: vi.fn(),
			scanDirectory: vi.fn(),
			getFileMetadata: vi.fn(),
			copyFile: vi.fn(),
			deleteFile: vi.fn(),
		} as unknown as IMediaStorage;

		mockTagRepository = {
			addTagsToMedia: vi.fn(),
		} as unknown as TagRepository;

		mockImageProcessor = {
			extractMetadata: vi.fn(),
		} as unknown as IImageProcessor;

		mockAuthorRepository = {
			create: vi.fn(),
			addMedia: vi.fn(),
		} as unknown as IAuthorRepository;

		mockProjectRepository = {
			findByMediaId: vi.fn(),
			addMedia: vi.fn(),
		} as unknown as IProjectRepository;

		mockCharacterRepository = {
			findByMediaId: vi.fn(),
			addToMedia: vi.fn(),
		} as unknown as CharacterRepository;

		mockIpRepository = {
			findByMediaId: vi.fn(),
			addMedia: vi.fn(),
		} as unknown as IIpRepository;

		mediaService = createMediaService({
			mediaRepository: mockMediaRepository,
			sourceRepository: mockSourceRepository,
			tagRepository: mockTagRepository,
			jobRepository: mockJobRepository,
			authorRepository: mockAuthorRepository,
			projectRepository: mockProjectRepository,
			characterRepository: mockCharacterRepository,
			ipRepository: mockIpRepository,
			storage: mockStorageService,
			imageProcessor: mockImageProcessor,
			transactionManager: { transaction: (callback) => callback("mock-tx") },
			eventPublisher: { publishSource: vi.fn(), notifyMediaCopied: vi.fn() },
			mediaDeletionEffects: { execute: vi.fn() },
			logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
			deferredActionExecutor: { execute: vi.fn() },
			mediaContextProcessor,
			copyMediaRegions: vi.fn(),
			moveGenerationHistory: vi.fn(),
		});
	});

	describe("searchMedia", () => {
		it("passes parsed pagination and defaults to global search", async () => {
			expectTypeOf(mediaService.searchMedia)
				.parameter(1)
				.toEqualTypeOf<MediaSearchRequestInput>();
			const result = { media: [], total: 0 };
			vi.mocked(mockMediaRepository.globalSearch).mockResolvedValue(result);

			await expect(
				mediaService.searchMedia(null, { limit: "5" }),
			).resolves.toEqual(result);
			expect(mockMediaRepository.globalSearch).toHaveBeenCalledWith({
				limit: 5,
				offset: 0,
				order: "desc",
			});
		});

		it("rejects invalid pagination before querying the repository", async () => {
			await expect(
				mediaService.searchMedia(null, { limit: "bad" }),
			).rejects.toThrow();
			expect(mockMediaRepository.globalSearch).not.toHaveBeenCalled();
		});
	});

	describe("getMediaDetails", () => {
		it("should return media details when found", async () => {
			const mediaId = "123e4567-e89b-42d3-a456-426614174000";
			const sourceId = "123e4567-e89b-42d3-a456-426614174001";
			const mockMedia: MediaDetails = {
				activity: {
					rating: 0,
					favorite: false,
					viewCount: 0,
					lastViewedAt: null,
				},
				id: mediaId,
				mediaSourceId: sourceId,
				filePath: "/path/to/image.png",
				fileName: "image.png",
				mediaType: "image",
				width: 800,
				height: 600,
				fileSize: 1024,
				description: null,
				status: "active",
				createdAt: new Date(),
				modifiedAt: new Date(),
				indexedAt: new Date(),
				tags: [],
				generationInfo: null,
				authors: [],
				urls: [],
				characters: [],
				ips: [],
			};

			(mockMediaRepository.getDetails as Mock).mockResolvedValue(mockMedia);

			const result = await mediaService.getMediaDetails(sourceId, mediaId);

			expect(mockMediaRepository.getDetails).toHaveBeenCalledWith(mediaId);
			expect(result).toBeDefined();
			expect(result.id).toBe(mediaId);
		});

		it("should throw error if media not found", async () => {
			const mediaId = "123e4567-e89b-42d3-a456-426614174999";
			const sourceId = "123e4567-e89b-42d3-a456-426614174888";
			(mockMediaRepository.getDetails as Mock).mockResolvedValue(null);

			await expect(
				mediaService.getMediaDetails(sourceId, mediaId),
			).rejects.toThrow(MEDIA_NOT_FOUND_REGEX);
		});
	});

	describe("uploadMedia", () => {
		it("returns a conflict from a separate server bundle without swallowing unrelated storage errors", async () => {
			const sourceId = "123e4567-e89b-42d3-a456-426614174001";
			const file = new File(
				[Buffer.from("89504e470d0a1a0a", "hex")],
				"test.png",
				{ type: "image/png" },
			);
			vi.resetModules();
			const { MediaFileConflictError } =
				await import("@solid-imager/core/errors");
			const conflict = new MediaFileConflictError("test.png");
			const failure = Object.assign(new Error("unavailable"), {
				name: "MediaFileConflictError",
				filePath: "test.png",
			});
			(mockSourceRepository.findById as Mock).mockResolvedValue({
				id: sourceId,
				type: "local",
				connectionInfo: { path: "/root" },
			});
			(mockStorageService.saveFile as Mock)
				.mockRejectedValueOnce(conflict)
				.mockRejectedValueOnce(failure);
			const upload = () =>
				mediaService.uploadMedia(sourceId, file, {
					overwrite: false,
					autoIncrement: false,
				});
			await expect(upload()).resolves.toMatchObject({
				success: false,
				conflict: { existingFile: "test.png" },
			});
			await expect(upload()).rejects.toBe(failure);
			expect(mockMediaRepository.upsert).not.toHaveBeenCalled();
		});

		it("should successfully upload and register media", async () => {
			const sourceId = "123e4567-e89b-42d3-a456-426614174001";
			const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");
			const file = new File([pngSignature], "test.png", { type: "image/png" });
			const options = {
				filename: "custom.png",
				description: "Test description",
				overwrite: true,
				autoIncrement: false,
			};

			const mockSource = {
				id: sourceId,
				type: "local",
				connectionInfo: { path: "/root" },
			};

			const mockFileInfo = {
				filePath: "custom.png",
				fileName: "custom.png",
				width: 100,
				height: 100,
				size: 4,
				createdAt: new Date(),
				modifiedAt: new Date(),
			};

			const mockMedia = {
				id: "new-media-id",
				...mockFileInfo,
				mediaSourceId: sourceId,
				mediaType: "image",
			};

			(mockSourceRepository.findById as Mock).mockResolvedValue(
				mockSource as any,
			);
			(mockStorageService.saveFile as Mock).mockResolvedValue(
				mockFileInfo as any,
			);
			(mockMediaRepository.upsert as Mock).mockResolvedValue(mockMedia as any);

			const result = await mediaService.uploadMedia(sourceId, file, options);

			expect(result.success).toBe(true);
			expect(mockStorageService.saveFile).toHaveBeenCalledWith(
				"/root",
				file,
				expect.objectContaining({
					filename: "custom.png",
					overwrite: true,
				}),
			);
			expect(mockMediaRepository.upsert).toHaveBeenCalled();
			expect(mockJobRepository.createIfUnique).not.toHaveBeenCalled();
		});
		it("rejects a batch upload before saving when the claim guard is missing", async () => {
			const owner = {
				workId: crypto.randomUUID(),
				importBatchId: crypto.randomUUID(),
				importTargetId: crypto.randomUUID(),
				attempt: 1,
			};
			await expect(
				mediaService.uploadMedia(
					crypto.randomUUID(),
					new File(["content"], "input.txt"),
					{ overwrite: true },
					owner,
				),
			).rejects.toThrow("claim guard");
			expect(mockStorageService.saveFile).not.toHaveBeenCalled();
		});
		it("resumes a saved batch upload after a database failure without another numbered file", async () => {
			const sourceId = crypto.randomUUID();
			const owner = {
				workId: crypto.randomUUID(),
				importBatchId: crypto.randomUUID(),
				importTargetId: crypto.randomUUID(),
				attempt: 1,
			};
			const file = new File(["content"], "input.txt");
			const options = { autoIncrement: true, overwrite: false };
			const info = {
				filePath: "input_(2).txt",
				fileName: "input_(2).txt",
				height: 1,
				width: 1,
				size: 7,
				createdAt: new Date(),
				modifiedAt: new Date(),
			};
			(mockSourceRepository.findById as Mock).mockResolvedValue({
				id: sourceId,
				type: "local",
				connectionInfo: { path: "/source" },
			});
			vi.mocked(mockStorageService.saveFile).mockResolvedValue(info);
			vi.mocked(mockStorageService.getFileMetadata).mockResolvedValue(info);
			(mockMediaRepository.upsert as Mock)
				.mockRejectedValueOnce(new Error("DB unavailable"))
				.mockResolvedValueOnce({ id: crypto.randomUUID() });
			const work = {
				payload: {},
				status: "in_progress",
				attemptCount: 1,
			} as any;
			vi.mocked(mockJobRepository.findById).mockResolvedValue(work);
			vi.mocked(mockJobRepository.update).mockImplementation(
				async (_id, data) => {
					work.payload = data.payload;
				},
			);
			await expect(
				mediaService.uploadMedia(sourceId, file, options, owner, (work) =>
					work(),
				),
			).rejects.toThrow("DB unavailable");
			work.attemptCount = 2;
			await expect(
				mediaService.uploadMedia(
					sourceId,
					file,
					options,
					{
						...owner,
						attempt: 2,
					},
					(work) => work(),
				),
			).resolves.toMatchObject({ success: true, filePath: info.filePath });
			expect(mockStorageService.saveFile).toHaveBeenCalledTimes(1);
			expect(mockStorageService.deleteFile).not.toHaveBeenCalled();
		});
	});

	describe("updateMedia", () => {
		it("should update media and call MediaProcessingService for characters/ips", async () => {
			expectTypeOf(mediaService.updateMedia)
				.parameter(2)
				.toEqualTypeOf<UpdateMediaRequestInput>();
			const mediaId = "123e4567-e89b-42d3-a456-426614174000";
			const sourceId = "123e4567-e89b-42d3-a456-426614174001";
			const updates = {
				description: "Updated desc",
				modifiedAt: "2026-01-15T00:00:00Z",
				characters: [{ name: "Char 1", confidence: 0.8 }],
				ips: [{ name: "IP 1" }],
			};

			(mockMediaRepository.findById as Mock).mockResolvedValue({
				id: mediaId,
				mediaSourceId: sourceId,
			});
			(mockMediaRepository.update as Mock).mockResolvedValue({ id: mediaId });

			await mediaService.updateMedia(sourceId, mediaId, updates);

			expect(mockMediaRepository.update).toHaveBeenCalledWith(
				mediaId,
				expect.objectContaining({
					description: "Updated desc",
					modifiedAt: new Date(updates.modifiedAt),
				}),
				expect.anything(),
			);

			expect(
				mediaContextProcessor.addContextMetadataToExistingMedia,
			).toHaveBeenCalledWith(
				mediaId,
				{
					characters: updates.characters,
					ips: updates.ips,
				},
				"mock-tx",
			);
		});
	});
});
