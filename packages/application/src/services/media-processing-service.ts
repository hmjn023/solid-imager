import { type } from "arktype";
import { admitRegisteredMedia } from "./process-media-job";
import path from "node:path";
import type {
	Character,
	CharacterRepository,
} from "@solid-imager/core/characters";
import type {
	Transaction,
	TransactionManager,
	IImageProcessor,
	IMediaStorage,
} from "@solid-imager/core/ports";
import type {
	Media,
	MediaMetadataContext,
	MediaReader,
	MediaWriter,
} from "@solid-imager/core/media";
import type { IAuthorRepository } from "@solid-imager/core/authors";
import type { IIpRepository } from "@solid-imager/core/ips";
import {
	importWorkOwner,
	type ImportWorkOwner,
	type RunAdmission,
	type Job,
	type JobOutput,
} from "@solid-imager/core/jobs";
import type { IProjectRepository } from "@solid-imager/core/projects";
import {
	type SourceRepository,
	localConnectionSchema,
} from "@solid-imager/core/sources";
import type { TagRepository } from "@solid-imager/core/tags";
import type { SourceEventPublisher } from "@solid-imager/core/events";
import { isRecord } from "@solid-imager/core/utils";
import type { IMediaProcessingService } from "../ports/media-processing-service";
import type { ILogger } from "../ports/logger";

export type MediaProcessingServiceDeps = {
	transactionManager: TransactionManager;
	sourceRepo: SourceRepository;
	mediaRepo: Pick<MediaReader, "findById"> &
		Pick<MediaWriter, "addUrls" | "create" | "update" | "upsertGenerationInfo">;
	tagRepo: TagRepository;
	authorRepo: IAuthorRepository;
	characterRepo: CharacterRepository;
	ipRepo: IIpRepository;
	projectRepo: IProjectRepository;
	jobRepo: RunAdmission;
	imageProcessor: IImageProcessor;
	mediaStorage: IMediaStorage;
	logger?: ILogger;
	enableAutoTagging: boolean;
	enableAutoCcipExtraction?: boolean;
	enableAutoEmbeddingExtraction?: boolean;
	supportedExtensions: {
		image: string[];
		video: string[];
		audio: string[];
	};
	generateThumbnail: (
		media: { id: string; filePath: string },
		sourcePath: string,
		mediaSourceId: string,
		job?: Job,
	) => Promise<void>;
	publishSourceEvent: SourceEventPublisher;
};

/** Registers media and processes jobs, including optional automatic tagging and CCIP extraction. */
class MediaProcessingServiceImpl implements IMediaProcessingService {
	private readonly transactionManager: TransactionManager;
	private readonly sourceRepo: SourceRepository;
	private readonly mediaRepo: MediaProcessingServiceDeps["mediaRepo"];
	private readonly tagRepo: TagRepository;
	private readonly authorRepo: IAuthorRepository;
	private readonly characterRepo: CharacterRepository;
	private readonly ipRepo: IIpRepository;
	private readonly projectRepo: IProjectRepository;
	private readonly jobRepo: RunAdmission;
	private readonly imageProcessor: IImageProcessor;
	private readonly mediaStorage: IMediaStorage;
	private enableAutoTagging: boolean;
	private enableAutoCcipExtraction: boolean;
	private enableAutoEmbeddingExtraction: boolean;
	private readonly supportedExtensions: MediaProcessingServiceDeps["supportedExtensions"];
	private readonly generateThumbnail: MediaProcessingServiceDeps["generateThumbnail"];
	private readonly publishSourceEvent: SourceEventPublisher;
	private readonly logger?: ILogger;

	constructor(deps: MediaProcessingServiceDeps) {
		this.transactionManager = deps.transactionManager;
		this.sourceRepo = deps.sourceRepo;
		this.mediaRepo = deps.mediaRepo;
		this.tagRepo = deps.tagRepo;
		this.authorRepo = deps.authorRepo;
		this.characterRepo = deps.characterRepo;
		this.ipRepo = deps.ipRepo;
		this.projectRepo = deps.projectRepo;
		this.jobRepo = deps.jobRepo;
		this.imageProcessor = deps.imageProcessor;
		this.mediaStorage = deps.mediaStorage;
		this.enableAutoTagging = deps.enableAutoTagging;
		this.enableAutoCcipExtraction = deps.enableAutoCcipExtraction ?? false;
		this.enableAutoEmbeddingExtraction =
			deps.enableAutoEmbeddingExtraction ?? false;
		this.supportedExtensions = deps.supportedExtensions;
		this.generateThumbnail = deps.generateThumbnail;
		this.publishSourceEvent = deps.publishSourceEvent;
		this.logger = deps.logger;
	}

	updateConfig(config: {
		enableAutoTagging: boolean;
		enableAutoCcipExtraction: boolean;
		enableAutoEmbeddingExtraction?: boolean;
	}): void {
		this.enableAutoTagging = config.enableAutoTagging;
		this.enableAutoCcipExtraction = config.enableAutoCcipExtraction;
		this.enableAutoEmbeddingExtraction =
			config.enableAutoEmbeddingExtraction ?? false;
	}

	async registerAndProcess(
		mediaSourceId: string,
		relativePath: string,
		contextMetadata?: Partial<MediaMetadataContext>,
		owner?: ImportWorkOwner,
	): Promise<Media> {
		const source = await this.sourceRepo.findById(mediaSourceId);
		if (source?.type !== "local") {
			throw new Error(
				`Source not found or not a local source: ${mediaSourceId}`,
			);
		}

		const connection = localConnectionSchema(source.connectionInfo);
		if (connection instanceof type.errors) {
			throw new Error(
				"Invalid local source connection info: missing or invalid path",
			);
		}
		const basePath = connection.path;
		const fullPath = path.join(basePath, relativePath);

		// Get file metadata
		const fileMetadata = await this.mediaStorage.getFileMetadata(fullPath);

		// Determine media type
		const ext = path.extname(relativePath).toLowerCase();
		const extensions = this.supportedExtensions;
		let mediaType: "image" | "video" | "audio" = "image";
		if (extensions.video.includes(ext)) {
			mediaType = "video";
		} else if (extensions.audio.includes(ext)) {
			mediaType = "audio";
		}

		const media = await this.transactionManager.transaction(async (tx) => {
			const registered = await this.mediaRepo.create(
				{
					mediaSourceId,
					filePath: relativePath,
					fileName: path.basename(relativePath),
					mediaType,
					width: fileMetadata.width,
					height: fileMetadata.height,
					fileSize: fileMetadata.size,
					description: contextMetadata?.description ?? null,
					createdAt: contextMetadata?.createdAt ?? fileMetadata.createdAt,
					modifiedAt: fileMetadata.modifiedAt,
				},
				tx,
			);
			if (contextMetadata)
				await this.registerContextMetadata(registered.id, contextMetadata, tx);
			await admitRegisteredMedia(
				this.jobRepo,
				tx,
				mediaSourceId,
				registered.id,
				basePath,
				owner,
			);
			return registered;
		});
		// Notify clients
		this.publishSourceEvent(mediaSourceId, "media-added", {
			mediaId: media.id,
			filePath: media.filePath,
		});

		return media;
	}

	async executeProcessMediaJob(job: Job, output?: JobOutput): Promise<void> {
		if (job.type !== "processMedia") {
			return;
		}

		const payload = job.payload;
		if (!isRecord(payload)) {
			throw new Error(`Missing payload or invalid payload in job ${job.id}`);
		}
		const mediaId = payload.mediaId;
		if (typeof mediaId !== "string") {
			throw new Error(`Missing or invalid mediaId in job payload ${job.id}`);
		}

		const media = await this.mediaRepo.findById(mediaId);
		if (!media) {
			if (output || importWorkOwner(job))
				throw new Error("Import target media no longer exists");
			this.logger?.warn({ mediaId }, "Media not found for processMedia job");
			return;
		}

		const sourcePath = payload.sourcePath;
		if (typeof sourcePath !== "string") {
			throw new Error(`Missing or invalid sourcePath in job payload ${job.id}`);
		}
		const mediaPath = path.join(sourcePath, media.filePath);

		const mediaSourceId = job.mediaSourceId;
		if (!mediaSourceId) {
			throw new Error(`Missing mediaSourceId in job ${job.id}`);
		}

		if (media.mediaSourceId !== mediaSourceId)
			throw new Error("Media not found in source");
		let saveMetadata: ((tx?: Transaction) => Promise<void>) | undefined;
		// Step 1: Metadata extraction
		if (payload.skipMetadataExtraction !== true) {
			try {
				const metadata = await this.imageProcessor.extractMetadata(mediaPath);

				saveMetadata = async (tx?: Transaction) => {
					await this.mediaRepo.upsertGenerationInfo(
						media.id,
						typeof metadata.prompt === "object" && metadata.prompt !== null
							? JSON.stringify(metadata.prompt)
							: typeof metadata.prompt === "string"
								? metadata.prompt
								: null,
						isRecord(metadata.workflow) ? metadata.workflow : null,
						...(tx ? [tx] : []),
					);

					if (metadata.tags.length > 0) {
						await this.tagRepo.addTagsToMedia(
							media.id,
							metadata.tags,
							"comfyui_workflow",
							...(tx ? [tx] : []),
						);
					}
				};
				if (!output) await saveMetadata();
			} catch (e) {
				this.logger?.warn(
					{ err: e, mediaId },
					"Metadata extraction failed, continuing...",
				);
			}
		}

		// Step 2: Thumbnail generation
		try {
			if (output)
				await this.generateThumbnail(media, sourcePath, mediaSourceId, job);
			else await this.generateThumbnail(media, sourcePath, mediaSourceId);
			const notify = () =>
				this.publishSourceEvent(mediaSourceId, "thumbnail-generated", {
					mediaId: media.id,
				});
			if (output) output.afterCommit = notify;
			else notify();
		} catch (e) {
			this.logger?.error({ err: e, mediaId }, "Thumbnail generation failed");
			if (media.mediaType === "video") {
				if (output || importWorkOwner(job)) throw e;
				return;
			}
		}

		// Step 3: AI tagging
		const supportsVisualInference =
			media.mediaType === "image" || media.mediaType === "video";
		const owner = importWorkOwner(job);
		if (output || owner) {
			const enqueue = async (
				queue: Pick<RunAdmission, "createIfUnique" | "create">,
			) => {
				if (!supportsVisualInference) return;
				const types = [
					...(this.enableAutoTagging && !payload.skipMetadataExtraction
						? ["auto_tagging"]
						: []),
					...(this.enableAutoEmbeddingExtraction
						? ["extract_embedding_vector"]
						: []),
					...(this.enableAutoCcipExtraction ? ["extract_ccip_vector"] : []),
				];
				for (const type of types) {
					const work = { type, mediaSourceId, payload: { mediaId } };
					if (!owner && type === "auto_tagging") await queue.create(work);
					else await queue.createIfUnique(work, owner);
				}
			};
			if (output)
				output.write = async (tx, queue) => {
					await saveMetadata?.(tx);
					await enqueue(queue);
				};
			else await enqueue(this.jobRepo);
			return;
		}

		if (
			this.enableAutoTagging &&
			!payload?.skipMetadataExtraction &&
			supportsVisualInference
		) {
			try {
				await this.jobRepo.create({
					type: "auto_tagging",
					mediaSourceId,
					payload: {
						mediaId: media.id,
					},
				});
			} catch (e) {
				this.logger?.warn(
					{ err: e, mediaId },
					"Failed to queue AI tagging job",
				);
			}
		}

		if (this.enableAutoEmbeddingExtraction && supportsVisualInference) {
			await this.jobRepo.createIfUnique({
				type: "extract_embedding_vector",
				mediaSourceId,
				payload: { mediaId: media.id },
			});
		}
		if (this.enableAutoCcipExtraction && supportsVisualInference) {
			try {
				await this.jobRepo.createIfUnique({
					type: "extract_ccip_vector",
					mediaSourceId,
					payload: {
						mediaId: media.id,
					},
				});
			} catch (e) {
				this.logger?.warn(
					{ err: e, mediaId },
					"Failed to queue CCIP vector extraction job",
				);
			}
		}
	}

	private async registerContextMetadata(
		mediaId: string,
		context: Partial<MediaMetadataContext>,
		tx?: Transaction,
	): Promise<void> {
		if (context.sourceUrls?.length) {
			await this.mediaRepo.addUrls(mediaId, context.sourceUrls, tx);
		}

		if (context.authors?.length) {
			await this.registerAuthors(mediaId, context.authors, tx);
		}

		if (context.tags?.length) {
			await this.tagRepo.addTagsToMedia(
				mediaId,
				context.tags.map((t) => ({
					name: t.name,
					type: t.type === "negative" ? "negative" : "positive",
					confidence: t.confidence ?? undefined,
				})),
				"user_provided",
				tx,
			);
		}

		if (context.ips?.length) {
			await this.registerIps(mediaId, context.ips, tx);
		}

		if (context.characters?.length) {
			await this.registerCharacters(
				mediaId,
				context.characters,
				context.ips?.map((ip) => ip.name),
				tx,
			);
		}

		if (context.projects?.length) {
			await this.registerProjects(mediaId, context.projects, tx);
		}
	}

	private async registerAuthors(
		mediaId: string,
		authors: NonNullable<MediaMetadataContext["authors"]>,
		tx?: Transaction,
	): Promise<void> {
		if (authors.length === 0) {
			return;
		}
		try {
			const allAuthors = await this.authorRepo.findOrCreateBulk(authors, tx);
			const authorIds = allAuthors.map((a) => a.id);
			await this.authorRepo.addMediaBulk(mediaId, authorIds, tx);
		} catch (e) {
			if (tx !== undefined) throw e;
			this.logger?.warn({ err: e }, "Failed to register authors");
		}
	}

	private async registerCharacters(
		mediaId: string,
		characters: NonNullable<MediaMetadataContext["characters"]>,
		currentIpNames?: string[],
		tx?: Transaction,
	): Promise<void> {
		if (characters.length === 0) {
			return;
		}

		try {
			// Step 1: Collect all unique IP names from character data
			const allIpNamesSet = new Set<string>();
			for (const charData of characters) {
				const ipNames =
					charData.linkedIps && charData.linkedIps.length > 0
						? charData.linkedIps
						: (currentIpNames ?? []);
				for (const name of ipNames) {
					allIpNamesSet.add(name);
				}
			}

			// Resolve all IP IDs in one query
			const allIpNames = [...allIpNamesSet];
			const allIpNameIdMap = new Map<string, string>();
			if (allIpNames.length > 0) {
				const foundIps = await this.ipRepo.findByNames(allIpNames, tx);
				for (const ip of foundIps) {
					allIpNameIdMap.set(ip.name, ip.id);
				}
			}

			// Step 2: Map character data to IP IDs and find existing characters
			const charNameIpIdsMap = new Map<string, string[]>();
			for (const charData of characters) {
				const ipNames =
					charData.linkedIps && charData.linkedIps.length > 0
						? charData.linkedIps
						: (currentIpNames ?? []);
				const ipIds: string[] = [];
				for (const name of ipNames) {
					const ipId = allIpNameIdMap.get(name);
					if (ipId) {
						ipIds.push(ipId);
					}
				}
				charNameIpIdsMap.set(charData.name, ipIds);
			}

			const charNames = characters.map((c) => c.name);
			const existingChars: Character[] = await this.characterRepo.findByNames(
				charNames,
				tx,
			);
			const existingCharMap = new Map(existingChars.map((c) => [c.name, c]));

			// Step 3: Build data for bulk findOrCreateBulk and IP updates
			const bulkCharData: Array<{ name: string; ipIds: string[] }> = [];
			const charsToUpdateIps: Array<{
				id: string;
				ipIds: string[];
			}> = [];

			for (const charData of characters) {
				const ipIds = charNameIpIdsMap.get(charData.name) ?? [];
				const existing = existingCharMap.get(charData.name);

				if (!existing) {
					bulkCharData.push({ name: charData.name, ipIds });
				} else if (ipIds.length > 0) {
					const existingIpIds = existing.ips?.map((i) => i.id) || [];
					const mergedIpIds = [...new Set([...existingIpIds, ...ipIds])];
					if (mergedIpIds.length > existingIpIds.length) {
						charsToUpdateIps.push({
							id: existing.id,
							ipIds: mergedIpIds,
						});
					}
				}
			}

			// Step 4: Bulk create new characters
			const newChars = await this.characterRepo.findOrCreateBulk(
				bulkCharData,
				"manual",
				tx,
			);

			// Step 5: Bulk update IPs for existing characters
			if (charsToUpdateIps.length > 0) {
				await this.characterRepo.updateIpsBulk(charsToUpdateIps, "manual", tx);
			}

			// Step 6: Bulk add characters to media
			const allChars = [...existingChars, ...newChars];
			const confidenceMap = new Map(
				characters.map((c) => [c.name, c.confidence]),
			);
			const charsToAddMedia = allChars.map((char) => ({
				id: char.id,
				confidence: confidenceMap.get(char.name) ?? 1,
			}));

			await this.characterRepo.addToMediaBulk(
				mediaId,
				charsToAddMedia,
				"manual",
				tx,
			);

			// Step 7: Bulk link character IPs to media
			const ipIdsSeen = new Set<string>();
			for (const char of allChars) {
				if (char.ips) {
					for (const ip of char.ips) {
						ipIdsSeen.add(ip.id);
					}
				}
			}
			const allIpIdsToLink = [...ipIdsSeen].map((id) => ({ id }));

			if (allIpIdsToLink.length > 0) {
				await this.ipRepo.addMediaBulk(
					mediaId,
					allIpIdsToLink,
					"character_link",
					tx,
				);
			}
		} catch (e) {
			if (tx !== undefined) throw e;
			this.logger?.warn({ err: e }, "Failed to register characters");
		}
	}

	private async registerIps(
		mediaId: string,
		ipsData: NonNullable<MediaMetadataContext["ips"]>,
		tx?: Transaction,
	): Promise<void> {
		// Normalize names and remove duplicates
		const normalizedIpsMap = new Map<
			string,
			NonNullable<MediaMetadataContext["ips"]>[number]
		>();
		for (const ip of ipsData) {
			const normalizedName = ip.name.trim();
			if (!normalizedName) continue;
			if (!normalizedIpsMap.has(normalizedName)) {
				normalizedIpsMap.set(normalizedName, ip);
			}
		}

		if (normalizedIpsMap.size === 0) {
			return;
		}

		try {
			const names = [...normalizedIpsMap.keys()];
			const allIps = await this.ipRepo.findOrCreateBulk(names, "manual", tx);

			// Build bulk media linkage with confidence from original data
			const ipsToLink = allIps.map((ip) => ({
				id: ip.id,
				confidence: normalizedIpsMap.get(ip.name)?.confidence ?? undefined,
			}));

			await this.ipRepo.addMediaBulk(mediaId, ipsToLink, "manual", tx);
		} catch (e) {
			if (tx !== undefined) throw e;
			this.logger?.warn({ err: e }, "Failed to register IPs");
		}
	}

	private async registerProjects(
		mediaId: string,
		projectsData: NonNullable<MediaMetadataContext["projects"]>,
		tx?: Transaction,
	): Promise<void> {
		if (projectsData.length === 0) {
			return;
		}
		const names = projectsData.map((p) => p.name);
		try {
			const allProjects = await this.projectRepo.findOrCreateBulk(names, tx);
			const projectIds = allProjects.map((p) => p.id);
			await this.projectRepo.addMediaBulk(mediaId, projectIds, tx);
		} catch (e) {
			if (tx !== undefined) throw e;
			this.logger?.warn({ err: e }, "Failed to register projects");
		}
	}

	async addContextMetadataToExistingMedia(
		mediaId: string,
		context: Partial<MediaMetadataContext>,
		tx?: Transaction,
	): Promise<void> {
		const media = await this.mediaRepo.findById(mediaId, tx);
		if (!media) {
			throw new Error(`Media not found: ${mediaId}`);
		}

		// Update description if provided
		if (context.description) {
			await this.mediaRepo.update(
				mediaId,
				{
					description: context.description,
				},
				tx,
			);
		}

		// Register related data
		await this.registerContextMetadata(mediaId, context, tx);
	}
}

export function createMediaProcessingService(
	deps: MediaProcessingServiceDeps,
): IMediaProcessingService {
	return new MediaProcessingServiceImpl(deps);
}
