import { admitRegisteredMedia } from "./process-media-job";
import type { UploadPhase, BeforeMediaPublish } from "../ports/media-service";
import type { ImportWorkOwner } from "@solid-imager/core/jobs";
import path from "node:path";
import type {
	IMediaStorage,
	MediaStorageResult,
	Transaction,
	TransactionManager,
} from "@solid-imager/core/ports";
import {
	MediaFileConflictError,
	ResourceNotFoundError,
} from "@solid-imager/core/errors";
import {
	type AddMediaRequest,
	mediaSourceIdSchema,
	type UploadMediaRequest,
	type UploadResponse,
	uploadMediaRequestSchema,
	uploadCheckpoint,
	type MediaReader,
	type MediaWriter,
} from "@solid-imager/core/media";
import { getMediaTypeFromExtension } from "@solid-imager/core/media/files";
import { isRecord } from "@solid-imager/core/utils";
import type { MediaRuns, RunAdmission } from "@solid-imager/core/jobs";
import {
	type SourceRepository,
	localConnectionSchema,
} from "@solid-imager/core/sources";

const SIGNATURES: Record<string, Buffer> = {
	png: Buffer.from("89504e470d0a1a0a", "hex"),
	jpg: Buffer.from("ffd8ff", "hex"),
	jpeg: Buffer.from("ffd8ff", "hex"),
	gif: Buffer.from("47494638", "hex"),
	webp: Buffer.from("52494646", "hex"), // RIFF
	mp4: Buffer.from("66747970", "hex"), // ftyp
	webm: Buffer.from("1a45dfa3", "hex"),
	mp3: Buffer.from("494433", "hex"), // ID3
	wav: Buffer.from("52494646", "hex"), // RIFF
};

const WEBP_SUBTYPE = Buffer.from("57454250", "hex"); // WEBP
const FILE_HEADER_BYTES = 12;
const WEBP_OFFSET = 8;
const WEBP_END = 12;

/** Check the leading bytes for recognized filename extensions; unknown extensions are not checked.
 * Throws when a recognized signature does not match. */
export async function validateFileSignature(
	file: File,
	filename: string,
): Promise<void> {
	const ext = path.extname(filename).toLowerCase().replace(".", "");
	const buffer = await file.slice(0, FILE_HEADER_BYTES).arrayBuffer();
	const bytes = new Uint8Array(buffer);

	if (ext in SIGNATURES) {
		const sig = SIGNATURES[ext];
		if (sig && !bytes.subarray(0, sig.length).every((b, i) => b === sig[i])) {
			throw new Error(`File signature mismatch for .${ext}`);
		}
	}

	if (
		ext === "webp" &&
		!bytes
			.subarray(WEBP_OFFSET, WEBP_END)
			.every((b, i) => b === WEBP_SUBTYPE[i])
	) {
		throw new Error("Invalid WEBP signature (missing WEBP)");
	}
}

export type MediaUploadRepository = Pick<MediaReader, "findByPath"> &
	Pick<MediaWriter, "upsert" | "addUrls">;

/** Normal publication and crash recovery must admit the same downstream work. */
export async function registerUploadedMedia(
	mediaRepository: Pick<MediaUploadRepository, "upsert" | "addUrls">,
	jobRepo: RunAdmission,
	tx: Transaction,
	validatedSourceId: string,
	basePath: string,
	fileInfo: MediaStorageResult,
	uploadRequest: UploadMediaRequest,
	owner?: ImportWorkOwner,
) {
	const mediaType = getMediaTypeFromExtension(fileInfo.fileName);

	const newMedia: AddMediaRequest = {
		mediaSourceId: validatedSourceId,
		filePath: fileInfo.filePath,
		fileName: fileInfo.fileName,
		mediaType,
		description: uploadRequest.description || null,
		width: fileInfo.width,
		height: fileInfo.height,
		fileSize: fileInfo.size,
		createdAt: fileInfo.createdAt,
		modifiedAt: fileInfo.modifiedAt,
	};

	const insertedMedia = await mediaRepository.upsert(newMedia, tx);
	if (uploadRequest.sourceUrl)
		await mediaRepository.addUrls(
			insertedMedia.id,
			[uploadRequest.sourceUrl],
			tx,
		);
	await admitRegisteredMedia(
		jobRepo,
		tx,
		validatedSourceId,
		insertedMedia.id,
		basePath,
		owner,
	);
	return insertedMedia.id;
}

/** Uploads to local sources, registers media and queues processing. Keep published files available for recovery if the database commit is uncertain. */
export class MediaUploadService {
	constructor(
		private readonly mediaRepository: MediaUploadRepository,
		private readonly sourceRepository: SourceRepository,
		private readonly storageService: IMediaStorage,
		private readonly jobRepo: MediaRuns,
		private readonly transactionManager: TransactionManager,
	) {}

	async uploadMedia(
		mediaSourceId: string,
		file: File,
		options: UploadMediaRequest,
		owner?: ImportWorkOwner,
		guard?: UploadPhase,
		beforePublish?: BeforeMediaPublish,
	): Promise<UploadResponse> {
		if (owner && !guard) throw new Error("Batch uploads require a claim guard");
		const phase: UploadPhase = guard ?? ((work) => work());
		const validatedSourceId = mediaSourceIdSchema.assert(mediaSourceId);
		const mediaSource = await this.sourceRepository.findById(validatedSourceId);

		if (!mediaSource) {
			throw new ResourceNotFoundError("Media Source", validatedSourceId);
		}

		if (mediaSource.type !== "local") {
			throw new Error(
				"Only local media sources are supported for uploads in Phase 1.",
			);
		}

		const connectionInfo = localConnectionSchema.assert(
			mediaSource.connectionInfo,
		);
		const basePath = connectionInfo.path;

		const uploadRequest = uploadMediaRequestSchema.assert(options);

		await validateFileSignature(file, uploadRequest.filename ?? file.name);

		// Standalone uploads publish the staged file only after every database write
		// succeeds. Batch uploads keep their independent savedUploadPath checkpoint.
		let registered = false;
		const register = async (
			fileInfo: MediaStorageResult,
			publish?: (tx: Transaction) => Promise<void>,
		) => {
			await this.transactionManager.transaction(async (tx) => {
				const mediaId = await registerUploadedMedia(
					this.mediaRepository,
					this.jobRepo,
					tx,
					validatedSourceId,
					basePath,
					fileInfo,
					uploadRequest,
					owner,
				);
				await beforePublish?.link(mediaId, tx);
				await publish?.(tx);
			});
			registered = true;
		};
		// Commit savedUploadPath independently of registration and downstream admission.
		let fileInfo: MediaStorageResult;
		try {
			fileInfo = await (async () => {
				const work = owner ? await this.jobRepo.findById(owner.workId) : null;
				if (
					owner &&
					(!work ||
						work.status !== "in_progress" ||
						work.attemptCount !== owner.attempt ||
						work.claimToken !== owner.claimToken ||
						work.cancelRequestedAt)
				)
					throw new Error("Upload no longer active");
				const payload = isRecord(work?.payload) ? work.payload : {};
				// Once a batch publishes a file, resume registration at that path. Saving
				// again could silently skip the item or create another numbered copy.
				const savedPath =
					typeof payload.savedUploadPath === "string"
						? payload.savedUploadPath
						: undefined;
				if (savedPath) {
					try {
						return {
							...(await this.storageService.getFileMetadata(
								path.join(basePath, savedPath),
							)),
							filePath: savedPath,
							fileName: path.basename(savedPath),
						};
					} catch (error) {
						if (!isRecord(error) || error.code !== "ENOENT") throw error;
					}
				}
				// Slow writes and metadata extraction run without the row lock, so heartbeats can renew it.
				const checkpoint = async (stored: MediaStorageResult) => {
					if (owner && !savedPath)
						await this.jobRepo.update(
							owner.workId,
							{ payload: { ...payload, ...uploadCheckpoint(stored.filePath) } },
							owner.attempt,
							owner.claimToken,
						);
				};
				let published = false;
				const stored = await this.storageService.saveFile(basePath, file, {
					...(savedPath
						? { filename: savedPath }
						: {
								filename: uploadRequest.filename,
								overwrite: uploadRequest.overwrite,
								autoIncrement: uploadRequest.autoIncrement,
							}),
					recovery: {
						sourceId: validatedSourceId,
						intent: () => {
							if (!owner)
								return {
									kind: "upload",
									generation: beforePublish?.generation,
									description: uploadRequest.description,
									sourceUrl: uploadRequest.sourceUrl,
								};
							if (!owner.claimToken)
								throw new Error("Batch upload requires a claim token");
							return {
								kind: "import_upload",
								workId: owner.workId,
								claimToken: owner.claimToken,
								attempt: owner.attempt,
							};
						},
					},
					publish: async (info, commit) => {
						if (owner) {
							await phase(async () => {
								await checkpoint(info);
								await commit();
							});
							published = true;
						} else await phase(() => register(info, commit));
					},
				});
				if (owner && !published) await phase(() => checkpoint(stored));
				return stored;
			})();
		} catch (error) {
			if (MediaFileConflictError.is(error)) {
				return {
					success: false,
					filePath: error.filePath,
					conflict: {
						existingFile: error.filePath,
						suggestedName: "",
					},
				};
			}
			throw error;
		}

		if (!registered) await phase(() => register(fileInfo));
		return {
			success: true,
			filePath: fileInfo.filePath,
			conflict: fileInfo.conflict as
				| { existingFile: string; suggestedName: string }
				| undefined,
		};
	}

	async registerExistingMedia(mediaSourceId: string, directoryPath: string) {
		const validatedSourceId = mediaSourceIdSchema.assert(mediaSourceId);
		const files = await this.storageService.scanDirectory(directoryPath);
		let failed = 0;
		let firstFailure: Error | undefined;
		for (const file of files) {
			try {
				const relativePath = path.relative(directoryPath, file);
				const existing = await this.mediaRepository.findByPath(
					validatedSourceId,
					relativePath,
				);

				if (existing) continue;

				const metadata = await this.storageService.getFileMetadata(file);
				const mediaType = getMediaTypeFromExtension(file);

				const newMedia: AddMediaRequest = {
					mediaSourceId: validatedSourceId,
					filePath: relativePath,
					fileName: path.basename(file),
					mediaType,
					width: metadata.width,
					height: metadata.height,
					fileSize: metadata.size,
					createdAt: metadata.createdAt,
					modifiedAt: metadata.modifiedAt,
					description: null,
				};

				await this.transactionManager.transaction(async (tx) => {
					const created = await this.mediaRepository.upsert(newMedia, tx);
					await admitRegisteredMedia(
						this.jobRepo,
						tx,
						validatedSourceId,
						created.id,
						directoryPath,
					);
				});
			} catch (error) {
				failed++;
				firstFailure ??= new Error("Failed to register media", {
					cause: error,
				});
			}
		}
		if (firstFailure)
			throw new Error(`Failed to register ${failed} file(s)`, {
				cause: firstFailure,
			});
	}
}
