import type { ILogger } from "../ports/logger";
import path from "node:path";
import type {
	IMediaStorage,
	Transaction,
	TransactionManager,
} from "@solid-imager/core/ports";
import {
	ResourceNotFoundError,
	UnreconciledStorageError,
} from "@solid-imager/core/errors";
import {
	type AddMediaRequest,
	type Media,
	mediaIdSchema,
	mediaSourceIdSchema,
	updateMediaRequestSchema,
	type MediaDetailsReader,
	type MediaReader,
	type MediaWriter,
	type UpdateMediaRequestInput,
} from "@solid-imager/core/media";
import type { IAuthorRepository } from "@solid-imager/core/authors";
import type { CharacterRepository } from "@solid-imager/core/characters";
import type { IIpRepository } from "@solid-imager/core/ips";
import type { RunAdmission } from "@solid-imager/core/jobs";
import type { IProjectRepository } from "@solid-imager/core/projects";
import {
	DEFAULT_PROVENANCE,
	normalizeProvenance,
} from "@solid-imager/core/shared";
import {
	type SourceRepository,
	localConnectionSchema,
} from "@solid-imager/core/sources";
import type {
	DeferredActions,
	DeferredSourceEvent,
	IDeferredActionExecutor,
	IMediaContextProcessor,
	ISourceEventPublisher,
	MediaDeletionTarget,
} from "../ports/media-service";

import type { MediaDeletionEffects } from "./media-deletion-effects";

export type MediaTransferRepository = Pick<MediaReader, "findById"> &
	Pick<MediaDetailsReader, "getAuthors" | "getUrls"> &
	Pick<MediaWriter, "create" | "update" | "delete" | "addUrls">;

export type TransferMediaMetadata = (
	sourceId: string,
	targetId: string,
	tx: Transaction,
) => Promise<void>;

/** Coordinates media updates, copying, moving and deletion across repositories and storage. */
export class MediaTransferService {
	constructor(
		private readonly mediaRepository: MediaTransferRepository,
		private readonly sourceRepository: SourceRepository,
		private readonly storageService: IMediaStorage,
		private readonly authorRepository: IAuthorRepository,
		private readonly projectRepository: IProjectRepository,
		private readonly characterRepository: CharacterRepository,
		private readonly ipRepository: IIpRepository,
		private readonly transactionManager: TransactionManager,
		private readonly jobRepo: RunAdmission,
		private readonly eventPublisher: ISourceEventPublisher,
		private readonly mediaDeletionEffects: MediaDeletionEffects,
		private readonly logger: ILogger,
		private readonly deferredActionExecutor: IDeferredActionExecutor,
		private readonly mediaContextProcessor: IMediaContextProcessor,
		private readonly copyMediaRegions: TransferMediaMetadata,
		private readonly moveGenerationHistory: TransferMediaMetadata,
	) {}

	async updateMedia(
		mediaSourceId: string,
		mediaId: string,
		updates: UpdateMediaRequestInput,
		tx?: Transaction,
	): Promise<Media> {
		const validatedSourceId = mediaSourceIdSchema.assert(mediaSourceId);
		const validatedMediaId = mediaIdSchema.assert(mediaId);
		const parsedUpdates = updateMediaRequestSchema.assert(updates);

		const execute = async (t: Transaction): Promise<Media> => {
			const media = await this.mediaRepository.findById(validatedMediaId, t);
			if (!media || media.mediaSourceId !== validatedSourceId) {
				throw new ResourceNotFoundError("Media", validatedMediaId);
			}

			const updatedMedia = await this.mediaRepository.update(
				validatedMediaId,
				parsedUpdates,
				t,
			);
			await this.mediaContextProcessor.addContextMetadataToExistingMedia(
				validatedMediaId,
				{
					sourceUrls: parsedUpdates.sourceUrls,
					authors: parsedUpdates.authors,
					characters: parsedUpdates.characters,
					ips: parsedUpdates.ips,
				},
				t,
			);

			return updatedMedia;
		};

		if (tx) {
			return await execute(tx);
		}
		const updatedMedia = await this.transactionManager.transaction(execute);
		return updatedMedia;
	}

	async copyMedia(
		sourceMediaId: string,
		targetSourceId: string,
		tx?: Transaction,
	): Promise<{ success: boolean; media: Media; deferred?: DeferredActions }> {
		const validatedSourceMediaId = mediaIdSchema.assert(sourceMediaId);
		const validatedTargetSourceId = mediaSourceIdSchema.assert(targetSourceId);

		const sourceMedia = await this.mediaRepository.findById(
			validatedSourceMediaId,
			tx,
		);
		if (!sourceMedia) {
			throw new ResourceNotFoundError("Source Media", validatedSourceMediaId);
		}

		const sourceSource = await this.sourceRepository.findById(
			sourceMedia.mediaSourceId,
			tx,
		);
		const targetSource = await this.sourceRepository.findById(
			validatedTargetSourceId,
			tx,
		);

		if (!(sourceSource && targetSource)) {
			throw new Error("Source or target media source not found.");
		}

		if (sourceSource.type !== "local" || targetSource.type !== "local") {
			throw new Error("Only local-to-local copy is supported in this version.");
		}

		const sourceConnection = localConnectionSchema.assert(
			sourceSource.connectionInfo,
		);
		const targetConnection = localConnectionSchema.assert(
			targetSource.connectionInfo,
		);
		const fullSourcePath = path.join(
			sourceConnection.path,
			sourceMedia.filePath,
		);

		const fileInfo = await this.storageService.copyFile(
			fullSourcePath,
			targetConnection.path,
			{
				filename: sourceMedia.fileName,
				autoIncrement: true,
			},
		);

		const newMedia: AddMediaRequest = {
			mediaSourceId: validatedTargetSourceId,
			filePath: fileInfo.filePath,
			fileName: fileInfo.fileName,
			mediaType: sourceMedia.mediaType,
			width: fileInfo.width,
			height: fileInfo.height,
			fileSize: fileInfo.size,
			description: sourceMedia.description,
			createdAt: sourceMedia.createdAt,
			modifiedAt: sourceMedia.modifiedAt,
		};

		const persist = async (t: Transaction) => {
			const media = await this.mediaRepository.create(newMedia, t);
			await this.copyMediaMetadata(validatedSourceMediaId, media.id, t);
			await this.copyMediaRegions(validatedSourceMediaId, media.id, t);
			return media;
		};
		let newMediaEntry: Media;
		let persisted = false;
		try {
			newMediaEntry = tx
				? await persist(tx)
				: await this.transactionManager.transaction(async (t) => {
						const created = await persist(t);
						persisted = true;
						return created;
					});
		} catch (error) {
			// A lost commit acknowledgement may still leave the destination committed.
			if (persisted) throw new UnreconciledStorageError([error]);
			try {
				await this.storageService.deleteFile(
					targetConnection.path,
					fileInfo.filePath,
				);
			} catch (cleanupError) {
				this.logger.error(
					{ err: cleanupError, filePath: fileInfo.filePath },
					"Failed to clean up copied file after DB failure",
				);
				throw new UnreconciledStorageError([error, cleanupError]);
			}
			throw error;
		}

		const sourcePath = targetConnection.path;
		const deferredJob = {
			mediaId: newMediaEntry.id,
			sourcePath,
			type: "processMedia" as const,
			payload: {
				mediaId: newMediaEntry.id,
				sourcePath,
				type: "processMedia",
			},
		};
		const deferredActions: DeferredActions = {
			jobs: [
				{
					mediaSourceId: validatedTargetSourceId,
					jobs: [deferredJob],
				},
			],
			sourceEvents: [],
		};

		const sourceEvent: DeferredSourceEvent = {
			mediaSourceId: validatedTargetSourceId,
			event: "media-copied",
			payload: {
				sourceMediaId,
				media: newMediaEntry,
				timestamp: new Date().toISOString(),
			},
		};

		if (tx) {
			deferredActions.sourceEvents.push(sourceEvent);
			return {
				success: true,
				media: newMediaEntry,
				deferred: deferredActions,
			};
		}

		if (this.jobRepo.requestMediaProcessing)
			await this.jobRepo.requestMediaProcessing(
				validatedTargetSourceId,
				newMediaEntry.id,
			);
		else
			await this.jobRepo.create({
				type: "processMedia",
				mediaSourceId: validatedTargetSourceId,
				payload: {
					mediaId: newMediaEntry.id,
					sourcePath,
					type: "processMedia",
				},
			});

		this.eventPublisher.notifyMediaCopied(
			sourceMediaId,
			validatedTargetSourceId,
			newMediaEntry,
		);

		return {
			success: true,
			media: newMediaEntry,
		};
	}

	async moveMedia(
		sourceMediaId: string,
		targetSourceId: string,
		tx?: Transaction,
	): Promise<{ success: boolean; media: Media; deferred?: DeferredActions }> {
		const execute = async (t: Transaction) => {
			const accumulatedDeferred: DeferredActions = {
				jobs: [],
				sourceEvents: [],
			};

			let copiedFileCleanup: { targetPath: string; filePath: string } | null =
				null;
			let copiedFileCreated = false;

			try {
				const copyResult = await this.copyMedia(
					sourceMediaId,
					targetSourceId,
					t,
				);
				if (copyResult.deferred) {
					accumulatedDeferred.jobs.push(...copyResult.deferred.jobs);
				}

				if (copyResult.success) {
					copiedFileCreated = true;
					const targetSource = await this.sourceRepository.findById(
						targetSourceId,
						t,
					);
					if (targetSource?.type === "local") {
						const conn = localConnectionSchema.assert(
							targetSource.connectionInfo,
						);
						copiedFileCleanup = {
							targetPath: conn.path,
							filePath: copyResult.media.filePath,
						};
					} else
						throw new Error(
							"The local transfer destination is no longer available.",
						);

					const sourceMedia = await this.mediaRepository.findById(
						sourceMediaId,
						t,
					);
					if (sourceMedia) {
						await this.moveGenerationHistory(
							sourceMediaId,
							copyResult.media.id,
							t,
						);
						accumulatedDeferred.mediaDeletion = {
							kind: "move",
							targets: [await this.deleteMediaRecord(sourceMedia, t)],
						};

						const sourceEvent: DeferredSourceEvent = {
							mediaSourceId: sourceMedia.mediaSourceId,
							event: "media-moved",
							payload: {
								type: "source",
								mediaId: sourceMediaId,
								targetId: targetSourceId,
								timestamp: new Date().toISOString(),
							},
						};
						const targetEvent: DeferredSourceEvent = {
							mediaSourceId: targetSourceId,
							event: "media-moved",
							payload: {
								type: "target",
								media: copyResult.media,
								sourceId: sourceMedia.mediaSourceId,
								timestamp: new Date().toISOString(),
							},
						};
						accumulatedDeferred.sourceEvents.push(sourceEvent, targetEvent);
					}
				}
				return {
					...copyResult,
					deferred: accumulatedDeferred,
				};
			} catch (error) {
				if (copiedFileCleanup) {
					try {
						await this.storageService.deleteFile(
							copiedFileCleanup.targetPath,
							copiedFileCleanup.filePath,
						);
					} catch (cleanupError) {
						this.logger.error(
							{ err: cleanupError, mediaId: sourceMediaId },
							"Failed to clean up copied file after move rollback",
						);
						throw new UnreconciledStorageError([error, cleanupError]);
					}
				} else if (copiedFileCreated)
					throw new UnreconciledStorageError([error]);
				throw error;
			}
		};

		if (tx) {
			return await execute(tx);
		}

		let transactionWorkComplete = false;
		let result: Awaited<ReturnType<typeof execute>>;
		try {
			result = await this.transactionManager.transaction(async (t) => {
				const transferred = await execute(t);
				transactionWorkComplete = true;
				return transferred;
			});
		} catch (error) {
			// A failed commit acknowledgement may leave the destination committed.
			if (transactionWorkComplete) throw new UnreconciledStorageError([error]);
			throw error;
		}

		if (result.deferred) {
			await this.deferredActionExecutor.execute(result.deferred);
		}

		return result;
	}

	async deleteMedia(
		mediaSourceId: string,
		mediaId: string,
		tx?: Transaction,
	): Promise<DeferredActions | undefined> {
		const validatedSourceId = mediaSourceIdSchema.assert(mediaSourceId);
		const validatedMediaId = mediaIdSchema.assert(mediaId);

		const execute = async (t: Transaction) => {
			const media = await this.mediaRepository.findById(validatedMediaId, t);
			if (!media) {
				throw new ResourceNotFoundError("Media", validatedMediaId);
			}
			if (media.mediaSourceId !== validatedSourceId) {
				throw new Error("Media not in specified source");
			}
			return this.deleteMediaRecord(media, t);
		};

		const target = tx
			? await execute(tx)
			: await this.transactionManager.transaction(execute);
		const mediaDeletion = { kind: "delete" as const, targets: [target] };
		if (tx) return { jobs: [], sourceEvents: [], mediaDeletion };
		await this.mediaDeletionEffects.execute(mediaDeletion);
	}

	private async deleteMediaRecord(
		media: Media,
		tx: Transaction,
	): Promise<MediaDeletionTarget> {
		const source = await this.sourceRepository.findById(
			media.mediaSourceId,
			tx,
		);
		const basePath =
			source?.type === "local"
				? localConnectionSchema.assert(source.connectionInfo).path
				: undefined;
		await this.mediaRepository.delete(media.id, tx);
		return {
			mediaSourceId: media.mediaSourceId,
			mediaId: media.id,
			filePath: media.filePath,
			basePath,
		};
	}

	private async copyMediaMetadata(
		sourceMediaId: string,
		newMediaId: string,
		tx?: Transaction,
	): Promise<void> {
		const sourceAuthors = await this.mediaRepository.getAuthors(
			sourceMediaId,
			tx,
		);
		if (sourceAuthors.length > 0) {
			await this.authorRepository.addMediaBulk(
				newMediaId,
				sourceAuthors.map((a: { id: string }) => a.id),
				tx,
			);
		}

		const sourceProjects = await this.projectRepository.findByMediaId(
			sourceMediaId,
			tx,
		);
		if (sourceProjects.length > 0) {
			await this.projectRepository.addMediaBulk(
				newMediaId,
				sourceProjects.map((p: { id: string }) => p.id),
				tx,
			);
		}

		const sourceCharacters = await this.characterRepository.getMediaCharacters(
			sourceMediaId,
			tx,
		);
		if (sourceCharacters.length > 0) {
			await this.characterRepository.addToMediaBulk(
				newMediaId,
				sourceCharacters.map((c) => ({
					id: c.id,
					confidence: c.confidence ?? undefined,
					source: normalizeProvenance(c.associationSource),
				})),
				DEFAULT_PROVENANCE,
				tx,
			);
		}

		const sourceIps = await this.ipRepository.getMediaIps(sourceMediaId, tx);
		if (sourceIps.length > 0) {
			await this.ipRepository.addMediaBulk(
				newMediaId,
				sourceIps.map((i) => ({
					id: i.id,
					confidence: i.confidence ?? undefined,
					source: normalizeProvenance(i.associationSource),
				})),
				DEFAULT_PROVENANCE,
				tx,
			);
		}

		const sourceUrls = await this.mediaRepository.getUrls(sourceMediaId, tx);
		if (sourceUrls.length > 0) {
			await this.mediaRepository.addUrls(
				newMediaId,
				sourceUrls.map((u: { url: string }) => u.url),
				tx,
			);
		}
	}
}
