import { resolveRemoteAiUrl } from "@solid-imager/core/config";
import path from "node:path";
import {
	batchedWrite,
	type JobOutput,
	type PublicationQueue,
} from "@solid-imager/core/jobs";
import type {
	IAiClient,
	Transaction,
	TransactionManager,
} from "@solid-imager/core/ports";
import type { CharacterRepository } from "@solid-imager/core/characters";
import type { IIpRepository } from "@solid-imager/core/ips";
import type { MediaReader, MediaWriter } from "@solid-imager/core/media";
import {
	type SourceRepository,
	localConnectionSchema,
} from "@solid-imager/core/sources";
import type { TagRepository as TagRepositoryDef } from "@solid-imager/core/tags";
import type { SourceEventPublisher } from "@solid-imager/core/events";
import {
	DEFAULT_MANUAL_CONFIDENCE,
	type CcipFeatureResponse,
	type TaggingResponse,
} from "@solid-imager/core/tagging";
import type { ILogger } from "../ports/logger";
import type { ITaggingService } from "../ports/tagging-service";
import type { ResolveVideoThumbnail } from "../ports/video-thumbnail";

export type TaggingServiceDeps = {
	aiClient: IAiClient;
	sourceRepo: SourceRepository;
	transactionManager: TransactionManager;
	mediaRepo: Pick<MediaReader, "findById"> &
		Pick<MediaWriter, "clearAiAssociations">;
	tagRepo: TagRepositoryDef;
	characterRepo: CharacterRepository;
	ipRepo: IIpRepository;
	logger?: ILogger;
	publishSourceEvent: SourceEventPublisher;
	readFileBuffer: (filePath: string) => Promise<ArrayBuffer>;
	resolveVideoThumbnail: ResolveVideoThumbnail;
};

/** Performs tagging and CCIP inference, using stored AI tags when available unless cache is skipped. */
class TaggingServiceImpl implements ITaggingService {
	private readonly aiClient: IAiClient;
	private readonly sourceRepo: SourceRepository;
	private readonly mediaRepo: TaggingServiceDeps["mediaRepo"];
	private readonly tagRepo: TagRepositoryDef;
	private readonly characterRepo: CharacterRepository;
	private readonly ipRepo: IIpRepository;
	private readonly publishSourceEvent: SourceEventPublisher;
	private readonly readFileBuffer: (filePath: string) => Promise<ArrayBuffer>;
	private readonly resolveVideoThumbnail: ResolveVideoThumbnail;
	private readonly logger?: ILogger;

	private readonly transactionManager: TransactionManager;

	constructor(deps: TaggingServiceDeps) {
		this.transactionManager = deps.transactionManager;
		this.aiClient = deps.aiClient;
		this.sourceRepo = deps.sourceRepo;
		this.mediaRepo = deps.mediaRepo;
		this.tagRepo = deps.tagRepo;
		this.characterRepo = deps.characterRepo;
		this.ipRepo = deps.ipRepo;
		this.publishSourceEvent = deps.publishSourceEvent;
		this.readFileBuffer = deps.readFileBuffer;
		this.resolveVideoThumbnail = deps.resolveVideoThumbnail;
		this.logger = deps.logger;
	}

	async isServiceAvailable(): Promise<boolean> {
		return await this.aiClient.healthCheck();
	}

	async getTags(imageBuffer: ArrayBuffer): Promise<TaggingResponse> {
		return await this.aiClient.tagImage(imageBuffer);
	}

	async getTagsForMedia(
		mediaSourceId: string,
		mediaId: string,
		options?: {
			skipCache?: boolean;
			cacheOnly?: boolean | "completed";
			output?: JobOutput;
		},
	): Promise<TaggingResponse | null> {
		const media = await this.mediaRepo.findById(mediaId);
		if (!media) {
			throw new Error(`Media not found: ${mediaId}`);
		}
		if (media.mediaSourceId !== mediaSourceId) {
			throw new Error("Media not found in source");
		}
		if (media.mediaType !== "image" && media.mediaType !== "video") {
			return {
				general: {},
				character: {},
				attributes: {},
				ips: [],
				ips_mapping: {},
			};
		}

		// 1. Check Cache (DB)
		if (!options?.skipCache) {
			const existingTags = await this.tagRepo.findByMediaId(mediaId);
			const aiTags = existingTags.filter((t) => t.source === "AI");

			// A joined attempt has already committed, even if no general tags were found.
			if (aiTags.length > 0 || options?.cacheOnly === "completed") {
				const aiCharacters = (
					await this.characterRepo.getMediaCharacters(mediaId)
				).filter((c) => c.associationSource === "AI");
				const aiIps = (await this.ipRepo.getMediaIps(mediaId)).filter(
					(i) => i.associationSource === "AI",
				);

				// Reconstruct response
				const response: TaggingResponse = {
					general: {},
					character: {},
					attributes: {},
					ips: aiIps.map((i) => i.name),
					ips_mapping: {},
				};

				for (const tag of aiTags) {
					response.general[tag.name] =
						tag.confidence ?? DEFAULT_MANUAL_CONFIDENCE;
					if (tag.attribute) {
						response.attributes[tag.name] = tag.attribute;
					}
				}
				for (const char of aiCharacters) {
					response.character[char.name] =
						char.confidence ?? DEFAULT_MANUAL_CONFIDENCE;
					response.attributes[char.name] = "character";
				}

				// ips_mapping: We need to know which IP a character belongs to.
				const ipMap = new Map<string, string>(); // id -> name
				for (const ip of aiIps) {
					ipMap.set(ip.id, ip.name);
				}

				for (const char of aiCharacters) {
					const matchedIpNames: string[] = [];
					for (const charIp of char.ips) {
						if (ipMap.has(charIp.id)) {
							const ipName = ipMap.get(charIp.id);
							if (ipName) {
								matchedIpNames.push(ipName);
							}
						}
					}
					if (matchedIpNames.length > 0) {
						response.ips_mapping[char.name] = matchedIpNames;
					}
				}

				return response;
			}
		}

		if (options?.cacheOnly) return null;
		const mediaSource = await this.sourceRepo.findById(mediaSourceId);

		if (!mediaSource) {
			throw new Error("Media source not found");
		}

		if (mediaSource.type !== "local") {
			this.logger?.error(
				{ mediaSourceId, type: mediaSource.type },
				"Only local media sources are supported for AI tagging.",
			);
			return null;
		}

		const connectionParse = localConnectionSchema.safeParse(
			mediaSource.connectionInfo,
		);
		if (!connectionParse.success) {
			throw new Error("Invalid local source connection info: missing path");
		}
		const fullPath =
			media.mediaType === "video"
				? await this.resolveVideoThumbnail(media)
				: path.join(connectionParse.data.path, media.filePath);

		let response: TaggingResponse;
		const canUsePathApi = this.isAiServiceLocal();

		if (canUsePathApi) {
			response = await this.aiClient.tagImageByPath(fullPath);
		} else {
			const buffer = await this.readFileBuffer(fullPath);
			response = await this.aiClient.tagImage(buffer);
		}

		const save = (tx: Transaction, queue?: PublicationQueue) =>
			this.saveTags(tx, { mediaId, response }, queue);
		const notify = () =>
			this.publishSourceEvent(mediaSourceId, "media-changed", {
				filePath: media.filePath,
				mediaId,
				timestamp: new Date().toISOString(),
			});
		if (options?.output) {
			options.output.write = save;
			options.output.afterCommit = notify;
		} else {
			await this.transactionManager.transaction(save);
			notify();
		}
		return response;
	}

	private readonly saveTags = batchedWrite<{
		mediaId: string;
		response: TaggingResponse;
	}>(async (tx, items) => {
		await this.mediaRepo.clearAiAssociations(
			items.length === 1 ? items[0].mediaId : items.map((item) => item.mediaId),
			tx,
		);
		const rows = items.map(({ mediaId, response }) => ({
			mediaId,
			tags: Object.entries(response.general).map(([name, confidence]) => ({
				name,
				type: "positive" as const,
				confidence,
				attribute: response.attributes?.[name],
			})),
		}));
		if (rows.length > 1 && this.tagRepo.addAiTagsMany)
			await this.tagRepo.addAiTagsMany(rows, tx);
		else
			for (const row of rows)
				await this.tagRepo.addTagsToMedia(row.mediaId, row.tags, "AI", tx);
		for (const { mediaId, response } of items)
			await this.saveEntities(mediaId, response, tx);
	});

	private async saveEntities(
		mediaId: string,
		response: TaggingResponse,
		tx: Transaction,
	) {
		// 2. IPs — bulk find-or-create
		const ipNames = response.ips;
		const ipNameIdMap = new Map<string, string>();

		if (ipNames.length > 0) {
			const allIps = await this.ipRepo.findOrCreateBulk(ipNames, "AI", tx);
			for (const ip of allIps) {
				ipNameIdMap.set(ip.name, ip.id);
			}
		}

		const ipsToLink: { id: string; confidence?: number }[] = [];
		for (const ipName of ipNames) {
			const ipId = ipNameIdMap.get(ipName);
			if (ipId) {
				ipsToLink.push({ id: ipId });
			}
		}

		if (ipsToLink.length > 0) {
			await this.ipRepo.addMediaBulk(mediaId, ipsToLink, "AI", tx);
		}

		// 3. Characters
		// ips_mapping: { charName: [ipName] }
		const charToIpIdsMap = new Map<string, string[]>();

		for (const [charName, linkedIpNames] of Object.entries(
			response.ips_mapping,
		)) {
			const ipIds: string[] = [];
			for (const linkedIpName of linkedIpNames) {
				const ipId = ipNameIdMap.get(linkedIpName);
				if (ipId) {
					ipIds.push(ipId);
				}
			}
			if (ipIds.length > 0) {
				charToIpIdsMap.set(charName, ipIds);
			}
		}

		const charNames = Object.keys(response.character);

		// Fetch existing characters in one query
		const existingChars = await this.characterRepo.findByNames(charNames, tx);
		const existingCharMap = new Map(existingChars.map((c) => [c.name, c]));

		// Build full character data for findOrCreateBulk:
		// For existing chars, merge existing IPs with newly detected IPs
		const bulkCharData: Array<{ name: string; ipIds: string[] }> = [];
		const charsNeedingUpdate: Array<{
			id: string;
			ipIds: string[];
		}> = [];

		for (const charName of charNames) {
			const newIpIds: string[] = charToIpIdsMap.get(charName) ?? [];
			const existing = existingCharMap.get(charName);

			if (!existing) {
				// New character — will be created by findOrCreateBulk
				bulkCharData.push({ name: charName, ipIds: newIpIds });
			} else if (existing.ips.length === 0 && newIpIds.length > 0) {
				// Existing character with no IPs — need to link IPs
				charsNeedingUpdate.push({ id: existing.id, ipIds: newIpIds });
			} else if (newIpIds.length > 0) {
				// Existing character with some IPs — append only new ones
				const existingIpIds = new Set(existing.ips.map((i) => i.id));
				const appendedIds: string[] = newIpIds.filter(
					(id) => !existingIpIds.has(id),
				);
				if (appendedIds.length > 0) {
					charsNeedingUpdate.push({
						id: existing.id,
						ipIds: [...existingIpIds, ...appendedIds],
					});
				}
			}
		}

		// Bulk create new characters with IP links
		const newChars = await this.characterRepo.findOrCreateBulk(
			bulkCharData,
			"AI",
			tx,
		);

		// Bulk IP updates for existing characters
		if (charsNeedingUpdate.length > 0) {
			await this.characterRepo.updateIpsBulk(charsNeedingUpdate, "AI", tx);
		}

		// Build character link list for addToMediaBulk
		const charsToLink: { id: string; confidence: number }[] = [];

		for (const char of existingChars) {
			const confidence = response.character[char.name];
			charsToLink.push({ id: char.id, confidence });
		}
		for (const char of newChars) {
			const confidence = response.character[char.name];
			if (confidence !== undefined) {
				charsToLink.push({ id: char.id, confidence });
			}
		}

		if (charsToLink.length > 0) {
			await this.characterRepo.addToMediaBulk(mediaId, charsToLink, "AI", tx);
		}
	}

	async getCcipFeature(imageBuffer: ArrayBuffer): Promise<CcipFeatureResponse> {
		return await this.aiClient.extractCcipFeature(imageBuffer);
	}

	async getCcipFeatureForMedia(
		mediaSourceId: string,
		mediaId: string,
	): Promise<CcipFeatureResponse> {
		const media = await this.mediaRepo.findById(mediaId);
		if (!media) {
			throw new Error(`Media not found: ${mediaId}`);
		}
		if (media.mediaSourceId !== mediaSourceId) {
			throw new Error("Media not found in source");
		}
		if (media.mediaType !== "image" && media.mediaType !== "video") {
			throw new Error(
				"CCIP feature extraction only supports images and video thumbnails",
			);
		}
		const mediaSource = await this.sourceRepo.findById(mediaSourceId);
		if (!mediaSource) {
			throw new Error("Media source not found");
		}

		if (mediaSource.type !== "local") {
			throw new Error("Only local media sources is supported.");
		}

		const connectionParse = localConnectionSchema.safeParse(
			mediaSource.connectionInfo,
		);
		if (!connectionParse.success) {
			throw new Error("Invalid local source connection info: missing path");
		}
		const fullPath =
			media.mediaType === "video"
				? await this.resolveVideoThumbnail(media)
				: path.join(connectionParse.data.path, media.filePath);

		const canUsePathApi = this.isAiServiceLocal();

		if (canUsePathApi) {
			return await this.aiClient.extractCcipFeatureByPath(fullPath);
		}
		const buffer = await this.readFileBuffer(fullPath);
		return await this.aiClient.extractCcipFeature(buffer);
	}

	async getCcipDifference(
		feature1: number[],
		feature2: number[],
	): Promise<number> {
		const result = await this.aiClient.calculateCcipDifference(
			feature1,
			feature2,
		);
		return result.difference;
	}

	async getCcipDistances(
		feature: number[],
		candidates: number[][],
	): Promise<number[]> {
		return await this.aiClient.calculateCcipDistances(feature, candidates);
	}

	private isAiServiceLocal(): boolean {
		return resolveRemoteAiUrl(this.aiClient.getBaseUrl?.()) === undefined;
	}
}

export function createTaggingService(
	deps: TaggingServiceDeps,
): ITaggingService {
	return new TaggingServiceImpl(deps);
}
