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
	type ImportWorkOwner,
	type RunAdmission,
} from "@solid-imager/core/jobs";
import type { IProjectRepository } from "@solid-imager/core/projects";
import {
	type SourceRepository,
	localConnectionSchema,
} from "@solid-imager/core/sources";
import type {
	TagDictionaryRepository,
	TagRepository,
} from "@solid-imager/core/tags";
import {
	DEFAULT_PROVENANCE,
	PROVENANCE,
	normalizeProvenance,
	shouldOverwriteProvenance,
} from "@solid-imager/core/shared";
import type { SourceEventPublisher } from "@solid-imager/core/events";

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
	tagDictionaryRepo?: Pick<TagDictionaryRepository, "findCharacterIps">;
	jobRepo: RunAdmission;
	mediaStorage: IMediaStorage;
	logger?: ILogger;
	supportedExtensions: {
		image: string[];
		video: string[];
		audio: string[];
	};
	publishSourceEvent: SourceEventPublisher;
};

/** Registers media and requests processing. */
class MediaProcessingServiceImpl implements IMediaProcessingService {
	private readonly transactionManager: TransactionManager;
	private readonly sourceRepo: SourceRepository;
	private readonly mediaRepo: MediaProcessingServiceDeps["mediaRepo"];
	private readonly tagRepo: TagRepository;
	private readonly authorRepo: IAuthorRepository;
	private readonly characterRepo: CharacterRepository;
	private readonly ipRepo: IIpRepository;
	private readonly projectRepo: IProjectRepository;
	private readonly tagDictionaryRepo?: Pick<
		TagDictionaryRepository,
		"findCharacterIps"
	>;
	private readonly jobRepo: RunAdmission;
	private readonly mediaStorage: IMediaStorage;
	private readonly supportedExtensions: MediaProcessingServiceDeps["supportedExtensions"];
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
		this.tagDictionaryRepo = deps.tagDictionaryRepo;
		this.jobRepo = deps.jobRepo;
		this.mediaStorage = deps.mediaStorage;
		this.supportedExtensions = deps.supportedExtensions;
		this.publishSourceEvent = deps.publishSourceEvent;
		this.logger = deps.logger;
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
					source: normalizeProvenance(t.source),
				})),
				DEFAULT_PROVENANCE,
				tx,
			);
		}

		if (context.ips?.length) {
			await this.registerIps(mediaId, context.ips, tx);
		}

		if (context.characters?.length) {
			await this.registerCharacters(mediaId, context.characters, tx);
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
		tx?: Transaction,
	): Promise<void> {
		if (characters.length === 0) {
			return;
		}

		try {
			// Normalize characters and keep the highest-ranked provenance per name.
			const normalizedCharsMap = new Map<
				string,
				{
					name: string;
					confidence: number | null | undefined;
					linkedIps: Set<string>;
					hasExplicitLinkedIps: boolean;
					source: string;
				}
			>();
			for (const charData of characters) {
				const name = charData.name.trim();
				if (!name) continue;
				const source = normalizeProvenance(charData.source);
				const hasExplicitLinkedIps = charData.linkedIps !== undefined;
				const existing = normalizedCharsMap.get(name);
				if (!existing) {
					normalizedCharsMap.set(name, {
						name,
						confidence: charData.confidence,
						linkedIps: new Set(charData.linkedIps ?? []),
						hasExplicitLinkedIps,
						source,
					});
					continue;
				}
				if (hasExplicitLinkedIps) {
					existing.hasExplicitLinkedIps = true;
				}
				for (const ipName of charData.linkedIps ?? []) {
					existing.linkedIps.add(ipName);
				}
				if (shouldOverwriteProvenance(existing.source, source)) {
					existing.source = source;
					existing.confidence = charData.confidence ?? existing.confidence;
				}
			}
			const normalizedChars = [...normalizedCharsMap.values()];
			if (normalizedChars.length === 0) {
				return;
			}

			// Step 1: Collect IP names only from explicit character linkedIps (never post-level IPs).
			const allIpNamesSet = new Set<string>();
			for (const charData of normalizedChars) {
				for (const name of charData.linkedIps) {
					const trimmed = name.trim();
					if (trimmed) allIpNamesSet.add(trimmed);
				}
			}

			// Resolve all explicit IP IDs in one query.
			const allIpNames = [...allIpNamesSet];
			const allIpNameIdMap = new Map<string, string>();
			if (allIpNames.length > 0) {
				const foundIps = await this.ipRepo.findByNames(allIpNames, tx);
				for (const ip of foundIps) {
					allIpNameIdMap.set(ip.name, ip.id);
				}
			}

			// Step 2: Map character data to explicit IP IDs and find existing characters.
			const charNameIpIdsMap = new Map<string, string[]>();
			for (const charData of normalizedChars) {
				const ipIds: string[] = [];
				for (const name of charData.linkedIps) {
					const ipId = allIpNameIdMap.get(name.trim());
					if (ipId) {
						ipIds.push(ipId);
					}
				}
				charNameIpIdsMap.set(charData.name, [...new Set(ipIds)]);
			}

			const charNames = normalizedChars.map((c) => c.name);
			const existingChars: Character[] = await this.characterRepo.findByNames(
				charNames,
				tx,
			);
			const existingCharMap = new Map(existingChars.map((c) => [c.name, c]));

			// Step 3: Group new characters and explicit character_ips updates by provenance source.
			const bulkCharDataBySource = new Map<
				string,
				Array<{ name: string; ipIds: string[] }>
			>();
			const charsToUpdateIpsBySource = new Map<
				string,
				Array<{ id: string; ipIds: string[] }>
			>();

			for (const charData of normalizedChars) {
				const ipIds = charNameIpIdsMap.get(charData.name) ?? [];
				const existing = existingCharMap.get(charData.name);

				if (!existing) {
					const list = bulkCharDataBySource.get(charData.source) ?? [];
					list.push({ name: charData.name, ipIds });
					bulkCharDataBySource.set(charData.source, list);
				} else if (ipIds.length > 0) {
					const list = charsToUpdateIpsBySource.get(charData.source) ?? [];
					list.push({ id: existing.id, ipIds });
					charsToUpdateIpsBySource.set(charData.source, list);
				}
			}

			// Step 4: Bulk create new characters preserving per-source master provenance.
			const newChars: Character[] = [];
			for (const [source, group] of bulkCharDataBySource) {
				const created = await this.characterRepo.findOrCreateBulk(
					group,
					source,
					tx,
				);
				newChars.push(...created);
			}

			// Step 5: Bulk merge explicit character_ips without clobbering higher-ranked links.
			for (const [source, group] of charsToUpdateIpsBySource) {
				await this.characterRepo.updateIpsBulk(group, source, tx);
			}

			// Step 6: Link dictionary character -> IP mappings when linkedIps was not explicitly provided.
			const allChars = [...existingChars, ...newChars];
			const charNamesForDictionary = normalizedChars
				.filter((c) => !c.hasExplicitLinkedIps)
				.map((c) => c.name);
			if (this.tagDictionaryRepo && charNamesForDictionary.length > 0) {
				const dictionaryIpsByChar =
					await this.tagDictionaryRepo.findCharacterIps(
						charNamesForDictionary,
						tx,
					);
				const dictIpNames = [
					...new Set(
						[...dictionaryIpsByChar.values()]
							.flat()
							.map((name) => name.trim())
							.filter((name) => name.length > 0),
					),
				];
				if (dictIpNames.length > 0) {
					const dictIps = await this.ipRepo.findOrCreateBulk(
						dictIpNames,
						PROVENANCE.DICTIONARY,
						tx,
					);
					const dictIpIdByName = new Map(dictIps.map((ip) => [ip.name, ip.id]));
					const charIdByName = new Map(allChars.map((c) => [c.name, c.id]));
					const dictUpdates: Array<{ id: string; ipIds: string[] }> = [];
					for (const [charName, ipNames] of dictionaryIpsByChar) {
						const charId = charIdByName.get(charName);
						if (!charId) continue;
						const ipIds = [
							...new Set(
								ipNames
									.map((name) => dictIpIdByName.get(name.trim()))
									.filter((id): id is string => id !== undefined),
							),
						];
						if (ipIds.length > 0) {
							dictUpdates.push({ id: charId, ipIds });
						}
					}
					if (dictUpdates.length > 0) {
						await this.characterRepo.updateIpsBulk(
							dictUpdates,
							PROVENANCE.DICTIONARY,
							tx,
						);
					}
				}
			}

			// Step 7: Bulk add characters to media with per-character link provenance.
			const charsToAddMedia = allChars.map((char) => {
				const entry = normalizedCharsMap.get(char.name);
				return {
					id: char.id,
					confidence: entry?.confidence ?? 1,
					source: entry?.source ?? DEFAULT_PROVENANCE,
				};
			});

			await this.characterRepo.addToMediaBulk(
				mediaId,
				charsToAddMedia,
				DEFAULT_PROVENANCE,
				tx,
			);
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
		// Normalize names and keep highest-ranked provenance per IP name.
		const normalizedIpsMap = new Map<
			string,
			{ name: string; confidence: number | null | undefined; source: string }
		>();
		for (const ip of ipsData) {
			const normalizedName = ip.name.trim();
			if (!normalizedName) continue;
			const source = normalizeProvenance(ip.source);
			const existing = normalizedIpsMap.get(normalizedName);
			if (!existing || shouldOverwriteProvenance(existing.source, source)) {
				normalizedIpsMap.set(normalizedName, {
					name: normalizedName,
					confidence: ip.confidence ?? existing?.confidence,
					source,
				});
			}
		}

		if (normalizedIpsMap.size === 0) {
			return;
		}

		try {
			const namesBySource = new Map<string, string[]>();
			for (const entry of normalizedIpsMap.values()) {
				const list = namesBySource.get(entry.source) ?? [];
				list.push(entry.name);
				namesBySource.set(entry.source, list);
			}

			const allIps = [];
			for (const [source, names] of namesBySource) {
				const found = await this.ipRepo.findOrCreateBulk(names, source, tx);
				allIps.push(...found);
			}

			// Build bulk media linkage with per-item provenance and confidence.
			const ipsToLink = allIps.map((ip) => {
				const entry = normalizedIpsMap.get(ip.name);
				return {
					id: ip.id,
					confidence: entry?.confidence ?? undefined,
					source: entry?.source ?? DEFAULT_PROVENANCE,
				};
			});

			await this.ipRepo.addMediaBulk(
				mediaId,
				ipsToLink,
				DEFAULT_PROVENANCE,
				tx,
			);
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
