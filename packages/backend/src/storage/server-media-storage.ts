import {
	reserveStage,
	renewStage,
	forgetStage,
	STAGE_DIRECTORY,
} from "./media-stage";
import { publishWithJournal } from "./media-publication";
import { trackPublishedLink } from "./publication";
import type { BigIntStats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type {
	IMediaStorage,
	MediaMetadata,
	MediaStorageResult,
} from "@solid-imager/core/ports";
import { MediaFileConflictError } from "@solid-imager/core/errors";
import type { conflictSchema } from "@solid-imager/core/media";
import { getErrorMessage } from "@solid-imager/core/utils";
import { logger } from "../logger";
import { getImageMetadata } from "../processing/bun-image";

import { resolveSafePath } from "./source-path";
export { resolveSafePath };

// A renderer-selected folder must stay inside the registered source, including
// when an intermediate directory already exists as a symlink.
async function checkMoveDirectory(base: string, file: string, create: boolean) {
	let directory = path.resolve(base);
	const relative = path.relative(directory, path.dirname(file));
	if (!relative) return;
	for (const part of relative.split(path.sep)) {
		directory = path.join(directory, part);
		if (create)
			await fs.mkdir(directory).catch((error: NodeJS.ErrnoException) => {
				if (error.code !== "EEXIST") throw error;
			});
		if (!(await fs.lstat(directory)).isDirectory())
			throw new Error("Invalid move directory");
	}
}

function sameFile(a: BigIntStats, b: BigIntStats) {
	return a.dev === b.dev && a.ino === b.ino;
}

async function removePublished(pathname: string, expected: BigIntStats) {
	const current = await fs.lstat(pathname, { bigint: true }).catch(() => null);
	if (current && sameFile(expected, current)) await fs.unlink(pathname);
}

async function copyExclusive(
	source: string,
	destination: string,
	expected: BigIntStats,
) {
	const input = await fs.open(source, "r");
	try {
		if (!sameFile(await input.stat({ bigint: true }), expected))
			throw new Error("Move source changed before copy");
		const output = await fs.open(
			destination,
			"wx",
			Number(expected.mode & 0o777n),
		);
		let identity: BigIntStats | undefined;
		try {
			try {
				identity = await output.stat({ bigint: true });
				const buffer = Buffer.allocUnsafe(1024 * 1024);
				for (;;) {
					const { bytesRead } = await input.read(
						buffer,
						0,
						buffer.length,
						null,
					);
					if (!bytesRead) break;
					let offset = 0;
					while (offset < bytesRead) {
						const { bytesWritten } = await output.write(
							buffer,
							offset,
							bytesRead - offset,
							null,
						);
						if (!bytesWritten) throw new Error("Incomplete file move");
						offset += bytesWritten;
					}
				}
				if ((await output.stat({ bigint: true })).size !== expected.size)
					throw new Error("Incomplete file move");
				await output.utimes(expected.atime, expected.mtime);
			} finally {
				await output.close();
			}
			if (!sameFile(identity, await fs.lstat(destination, { bigint: true })))
				throw new Error("Move destination changed during copy");
			return identity;
		} catch (error) {
			if (identity) await removePublished(destination, identity);
			throw error;
		}
	} finally {
		await input.close();
	}
}

// Pin the source inode before publishing a link. A concurrent editor save
// can then neither become the new destination nor be mistaken for our file.
async function publishMove(
	source: string,
	destination: string,
	expected: BigIntStats,
	staging: string,
) {
	const pin = path.join(
		staging,
		source === path.join(staging, "moving") ? "restore-pin" : "pinned",
	);
	try {
		await fs.link(source, pin);
		try {
			if (!sameFile(expected, await fs.lstat(pin, { bigint: true })))
				throw new Error("Move source changed before link");
			await fs.link(pin, destination);
			return { copied: false, published: expected };
		} finally {
			await fs
				.unlink(pin)
				.catch((error: Error) =>
					logger.warn({ error, pin }, "Could not remove temporary move link"),
				);
		}
	} catch (error) {
		if (!(
			error instanceof Error &&
			"code" in error &&
			["EPERM", "EOPNOTSUPP", "ENOTSUP", "ENOSYS", "EXDEV", "EMLINK"].includes(
				String(error.code),
			)
		))
			throw error;
		return {
			copied: true,
			published: await copyExclusive(source, destination, expected),
		};
	}
}

async function publishMediaFile(
	targetPath: string,
	contents: Blob | ArrayBuffer | Uint8Array,
	overwrite: boolean | undefined,
	publish: (
		metadata: MediaMetadata,
		commit: () => Promise<void>,
		stagedPath: string,
		stageId?: string,
	) => Promise<void>,
	journal?: { sourceId: string; basePath: string },
): Promise<MediaMetadata> {
	const parent = path.dirname(targetPath);
	const staging = await fs.mkdtemp(path.join(parent, ".solid-imager-"));
	const stagedPath = path.join(staging, path.basename(targetPath));

	let stageId: string | undefined;
	let stop: (() => void) | undefined;
	try {
		if (journal) {
			stageId = await reserveStage(journal.sourceId, journal.basePath, staging);
			stop = renewStage(stageId);
		}
		await Bun.write(stagedPath, contents);
		const metadata = await ServerMediaStorage.getFileMetadata(stagedPath);
		// Existing readers keep the previous inode while new readers get the entire replacement.
		await publish(
			metadata,
			async () => {
				if (overwrite) {
					await fs.rename(stagedPath, targetPath);
				} else {
					await fs.link(stagedPath, targetPath);
					trackPublishedLink(stagedPath, targetPath);
				}
			},
			stagedPath,
			stageId,
		);
		return metadata;
	} finally {
		stop?.();
		await fs
			.rm(staging, { force: true, recursive: true })
			.then(() => (stageId ? forgetStage(stageId) : undefined))
			.catch((err) => {
				logger.warn({ err, staging }, "Failed to remove staged media");
			});
	}
}

export const ServerMediaStorage: IMediaStorage = {
	async saveFile(
		basePath: string,
		file: { name: string; arrayBuffer(): Promise<ArrayBuffer | Uint8Array> },
		options: Parameters<IMediaStorage["saveFile"]>[2],
	): Promise<MediaStorageResult> {
		const uploadRequest = options;
		let targetFileName = uploadRequest.filename || file.name;

		let targetFilePath = resolveSafePath(basePath, targetFileName);
		let relativeFilePath = path.relative(basePath, targetFilePath);
		let conflict: typeof conflictSchema.infer | undefined;

		// Handle file name conflicts
		let counter = 0;
		while (
			await fs
				.stat(targetFilePath)
				.then(() => true)
				.catch(() => false)
		) {
			if (uploadRequest.overwrite) {
				break; // Overwrite existing file
			}

			if (!uploadRequest.autoIncrement) {
				throw new MediaFileConflictError(relativeFilePath);
			}

			counter++;
			const ext = path.extname(file.name);
			const base = path.basename(file.name, ext);
			targetFileName = `${base}_${counter}${ext}`;
			targetFilePath = resolveSafePath(basePath, targetFileName);
			relativeFilePath = path.relative(basePath, targetFilePath);
			conflict = {
				existingFile: path.relative(
					basePath,
					resolveSafePath(basePath, uploadRequest.filename || file.name),
				),
				suggestedName: targetFileName,
			};
		}

		const metadata = await publishMediaFile(
			targetFilePath,
			await file.arrayBuffer(),
			uploadRequest.overwrite,
			(metadata, commit, stagedPath, stageId) =>
				publishWithJournal(
					stageId,
					stagedPath,
					{
						...metadata,
						filePath: relativeFilePath,
						fileName: targetFileName,
						conflict,
					},
					options,
					commit,
				),
			options.recovery && { sourceId: options.recovery.sourceId, basePath },
		).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "EEXIST")
				throw new MediaFileConflictError(relativeFilePath);
			throw error;
		});
		return {
			filePath: relativeFilePath,
			fileName: targetFileName,
			...metadata,
			conflict,
		};
	},

	async deleteFile(basePath: string, filePath: string): Promise<void> {
		const fullPath = resolveSafePath(basePath, filePath);

		// Check if exists
		try {
			await fs.unlink(fullPath);
		} catch (error: unknown) {
			if (
				error &&
				typeof error === "object" &&
				"code" in error &&
				error.code === "ENOENT"
			) {
				return; // Already deleted
			}
			throw error;
		}
	},

	async getFile(basePath: string, filePath: string): Promise<Uint8Array> {
		const fullPath = resolveSafePath(basePath, filePath);
		return await Bun.file(fullPath).bytes();
	},

	async scanDirectory(basePath: string): Promise<string[]> {
		const files: string[] = [];
		const queue: string[] = [basePath];
		let head = 0;

		while (head < queue.length) {
			const dir = queue[head++];

			// Periodically clear processed entries to prevent unbounded memory growth
			if (head > 100) {
				queue.splice(0, head);
				head = 0;
			}

			try {
				const dirents = await fs.readdir(dir, { withFileTypes: true });
				for (const dirent of dirents) {
					const res = path.resolve(dir, dirent.name);
					if (dirent.isDirectory()) {
						if (!STAGE_DIRECTORY.test(dirent.name)) queue.push(res);
					} else {
						// Video checkpoints live beside published files so hard links stay on one filesystem.
						if (
							!/^\.[a-f0-9-]{36}-(?:vx-\d+-\d+|ugoira-[a-f0-9-]{36})\.mp4$/i.test(
								dirent.name,
							)
						)
							files.push(res);
					}
				}
			} catch (_e) {
				// Ignore errors
			}
		}

		return files;
	},

	async getFileMetadata(fullPath: string): Promise<MediaMetadata> {
		const stats = await fs.stat(fullPath);
		const ext = path.extname(fullPath).toLowerCase();

		// Video formats
		if ([".mp4", ".webm", ".mov", ".mkv", ".avi"].includes(ext)) {
			const { getFfmpeg } = await import("../utils/ffmpeg");
			const ffmpeg = getFfmpeg();

			return new Promise<MediaMetadata & { duration?: number }>(
				(resolve, reject) => {
					ffmpeg.ffprobe(fullPath, (err, videoData) => {
						if (err) {
							reject(
								new Error(
									`Could not extract video metadata for ${fullPath}: ${getErrorMessage(err)}`,
								),
							);
							return;
						}

						// Find video stream
						const videoStream = videoData.streams.find(
							(s) => s.codec_type === "video",
						);
						if (!(videoStream?.width && videoStream?.height)) {
							reject(
								new Error(
									`No video stream found or missing dimensions for ${fullPath}`,
								),
							);
							return;
						}

						resolve({
							width: videoStream.width,
							height: videoStream.height,
							size: stats.size,
							createdAt: stats.birthtime,
							modifiedAt: stats.mtime,
							duration: videoData.format.duration,
						});
					});
				},
			);
		}

		// Audio formats
		if ([".mp3", ".wav", ".ogg", ".m4a"].includes(ext)) {
			return {
				width: 0,
				height: 0,
				size: stats.size,
				createdAt: stats.birthtime,
				modifiedAt: stats.mtime,
			};
		}

		// Image formats (try Bun.Image, then sharp, then ffprobe for misidentified videos)
		try {
			const metadata = await getImageMetadata(fullPath);

			if (metadata.width && metadata.height) {
				return {
					width: metadata.width,
					height: metadata.height,
					size: stats.size,
					createdAt: stats.birthtime,
					modifiedAt: stats.mtime,
				};
			}
		} catch {
			// Both image decoders failed — possibly a video with an image extension, fall through to ffprobe
		}

		// Fallback: try ffprobe for video files that were misidentified as images
		try {
			const { getFfmpeg, resolveFfmpegPath } = await import("../utils/ffmpeg");
			await resolveFfmpegPath();
			const ffmpeg = getFfmpeg();

			return new Promise<MediaMetadata>((resolve, reject) => {
				ffmpeg.ffprobe(fullPath, (err, probeData) => {
					if (err) {
						reject(
							new Error(
								`Could not extract media metadata for ${fullPath}: ${getErrorMessage(err)}`,
							),
						);
						return;
					}

					const videoStream = probeData.streams.find(
						(s) => s.codec_type === "video",
					);
					if (videoStream?.width && videoStream?.height) {
						resolve({
							width: videoStream.width,
							height: videoStream.height,
							size: stats.size,
							createdAt: stats.birthtime,
							modifiedAt: stats.mtime,
						});
						return;
					}

					// No video stream found — maybe it's audio
					if (probeData.streams.length > 0) {
						resolve({
							width: 0,
							height: 0,
							size: stats.size,
							createdAt: stats.birthtime,
							modifiedAt: stats.mtime,
						});
						return;
					}

					reject(
						new Error(`Could not extract media dimensions for ${fullPath}`),
					);
				});
			});
		} catch {
			throw new Error(`Could not extract media dimensions for ${fullPath}`);
		}
	},

	async copyFile(
		sourcePath: string,
		targetBasePath: string,
		options: Parameters<IMediaStorage["copyFile"]>[2],
	): Promise<MediaStorageResult> {
		const uploadRequest = options;
		const sourceFileName = path.basename(sourcePath);
		let targetFileName = uploadRequest.filename || sourceFileName;

		let targetFilePath = resolveSafePath(targetBasePath, targetFileName);
		let relativeFilePath = path.relative(targetBasePath, targetFilePath);
		let conflict: typeof conflictSchema.infer | undefined;

		// Handle file name conflicts
		let counter = 0;
		while (
			await fs
				.stat(targetFilePath)
				.then(() => true)
				.catch(() => false)
		) {
			if (uploadRequest.overwrite) {
				break; // Overwrite existing file
			}

			if (!uploadRequest.autoIncrement) {
				conflict = {
					existingFile: relativeFilePath,
					suggestedName: "",
				};
				throw new Error("File already exists and overwrite is not allowed.");
			}

			counter++;
			const ext = path.extname(sourceFileName);
			const base = path.basename(sourceFileName, ext);
			targetFileName = `${base}_${counter}${ext}`;
			targetFilePath = resolveSafePath(targetBasePath, targetFileName);
			relativeFilePath = path.relative(targetBasePath, targetFilePath);
			conflict = {
				existingFile: path.relative(
					targetBasePath,
					resolveSafePath(
						targetBasePath,
						uploadRequest.filename || sourceFileName,
					),
				),
				suggestedName: targetFileName,
			};
		}

		const metadata = await publishMediaFile(
			targetFilePath,
			Bun.file(sourcePath),
			uploadRequest.overwrite,
			(metadata, commit) => commit(),
		).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "EEXIST")
				throw new MediaFileConflictError(relativeFilePath);
			throw error;
		});
		return {
			filePath: relativeFilePath,
			fileName: targetFileName,
			...metadata,
			conflict,
		};
	},

	async moveFile(
		basePath: string,
		sourcePath: string,
		targetPath: string,
	): Promise<void> {
		const fullSourcePath = resolveSafePath(basePath, sourcePath);
		const fullTargetPath = resolveSafePath(basePath, targetPath);

		if (fullSourcePath === fullTargetPath) return;
		await checkMoveDirectory(basePath, fullSourcePath, false);
		const original = await fs.lstat(fullSourcePath, { bigint: true });
		if (!original.isFile()) throw new Error("Invalid move source");
		await checkMoveDirectory(basePath, fullTargetPath, true);
		// Publish exclusively. A later editor save must never be unlinked by name.
		const staging = await fs.mkdtemp(
			path.join(path.dirname(fullSourcePath), ".solid-imager-"),
		);
		const held = path.join(staging, "moving");
		try {
			const { copied, published } = await publishMove(
				fullSourcePath,
				fullTargetPath,
				original,
				staging,
			);
			try {
				await fs.rename(fullSourcePath, held);
				try {
					const current = await fs.lstat(held, { bigint: true });
					if (
						!sameFile(current, original) ||
						(copied &&
							(current.size !== original.size ||
								current.mtimeNs !== original.mtimeNs))
					)
						throw new Error("Move source changed during transfer");
					if (
						!sameFile(
							published,
							await fs.lstat(fullTargetPath, { bigint: true }),
						)
					)
						throw new Error("Move destination changed during transfer");
					await fs.unlink(held);
				} catch (error) {
					// Restore without overwriting yet another save. Keep the held file
					// for recovery if the original path has already been reused.
					try {
						const stat = await fs.lstat(held, { bigint: true });
						if (!stat.isFile())
							throw new Error("Move source is no longer a file");
						await publishMove(held, fullSourcePath, stat, staging);
						await fs.unlink(held);
					} catch (restoreError) {
						throw new AggregateError(
							[error, restoreError],
							`Recover move source from ${held}`,
						);
					}
					throw error;
				}
			} catch (error) {
				await removePublished(fullTargetPath, published);
				throw error;
			}
		} finally {
			await fs.rmdir(staging).catch(() => undefined);
		}
	},
};
