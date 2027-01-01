import "@solid-imager/core/ark-config";
import { exportRegions, restoreRegions } from "./region-backup";
import type {
	Job,
	SourceExportProvenanceFilter,
	SourceExportScope,
} from "@solid-imager/core/jobs";
import { lockCurrentJob } from "../jobs/claim-guard";
import {
	invalidateLibraryReads,
	sourceMediaCountsCache,
} from "./library-read-cache";
import type { NewAuthor, AuthorPlatform } from "@solid-imager/core/authors";
import { createReadStream, createWriteStream, type Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { type } from "arktype";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { finished, pipeline } from "node:stream/promises";
import {
	type MediaDumpItem,
	type MediaSearchCursor,
	mediaDumpItemSchema,
} from "@solid-imager/core/media";
import type { SearchGroup } from "@solid-imager/core/search";
import { localConnectionSchema } from "@solid-imager/core/sources";
import { getErrorMessage } from "@solid-imager/core/utils";
import { lockTagNames, resolveTagNameRedirects } from "@solid-imager/db";
import { SQL, type TransactionSQL } from "bun";
import { inArray, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { extract, pack, type Pack } from "tar-stream";
import { createBunSqlDatabase, db } from "../db";
import {
	copyBackupMediaTags,
	type BackupMediaTagRow,
} from "../db/backup-media-tags";
import { getExecutor } from "../db/executor";
import { MediaRepository } from "../db/repositories";
import {
	authors,
	characterIps,
	characters,
	ips,
	mediaAuthors,
	mediaCharacters,
	mediaGenerationInfo,
	mediaIps,
	mediaProjects,
	medias,
	mediaTags,
	mediaUrls,
	projects,
	tags,
} from "../db/schema";
import { logger } from "../logger";
import { getJobTransferRoot } from "./job-transfer-storage";
import { getDriver } from "../storage/factory";
import { nodeStreamToWebReadable } from "../utils/stream-utils";

type JsonValue =
	| string
	| number
	| boolean
	| null
	| JsonValue[]
	| { [key: string]: JsonValue };

function authorRestoreKey(author: NewAuthor & { id?: string }): string {
	const primary = author.accounts?.[0];
	const platform = primary?.platform ?? author.platform;
	const remoteId = primary?.remoteId ?? author.remoteId;
	const accountId = primary?.accountId ?? author.accountId;
	return platform && remoteId
		? `${platform}:id:${remoteId}`
		: accountId
			? `${platform ?? "unknown"}:handle:${platform === "twitter" ? accountId.replace(/^@/, "").toLowerCase() : accountId}`
			: author.id
				? `archive:${author.id}`
				: `name:${author.name}`;
}

interface MediaListQueryItem {
	id: string;
	filePath: string;
	fileName: string;
	description: string | null;
	width: number | null;
	height: number | null;
	fileSize: number | null;
	mediaType: string;
	createdAt: Date | string;
	modifiedAt: Date | string;
	indexedAt: Date | string;
	generationInfo?: {
		prompt: string | null;
		negativePrompt: string | null;
		modelName: string | null;
		seed: number | null;
		steps: number | null;
		cfgScale: number | null;
		aiGenerated: boolean | null;
		workflow: unknown;
		metadata: unknown;
	} | null;
	urls: { url: string }[];
	tags: {
		tag: { name: string };
		tagType: string;
		confidence: number | null;
		source: string;
	}[];
	authors: {
		id?: string;
		name: string;
		accounts?: {
			platform: AuthorPlatform | null;
			accountId: string;
			remoteId?: string | null;
			displayName?: string | null;
			profileUrl?: string | null;
			observedAt?: Date | null;
		}[];
	}[];
	characters: {
		character: {
			name: string;
			description: string | null;
			ips?: { name: string }[] | null;
		};
		confidence: number | null;
		source: string;
	}[];
	ips: {
		ip: { name: string; description: string | null };
		confidence: number | null;
		source: string;
	}[];
	projects: {
		project: { name: string; description: string | null };
	}[];
}

type BackupDbClient = Pick<
	typeof db,
	"delete" | "insert" | "query" | "select" | "update"
>;

const TarStagingDirectory = path.resolve(
	getJobTransferRoot(),
	"..",
	"tar-staging",
);

/**
 * Validates that a path is relative and does not contain traversal segments.
 */
function validateRelativePath(p: string): void {
	if (!p) {
		return;
	}
	const normalized = path.normalize(p);
	// Check for absolute paths (start with /) or traversal (..)
	// Note: path.isAbsolute check depends on OS, but we want to block starting with / anywhere basically for backups
	if (path.isAbsolute(p) || p.startsWith("/") || normalized.includes("..")) {
		throw new Error(`Invalid path in backup: ${p}`);
	}
}

async function writeWithBackpressure(
	stream: Writable,
	chunk: string,
): Promise<void> {
	if (stream.write(chunk)) {
		return;
	}

	await new Promise<void>((resolve, reject) => {
		const cleanup = () => {
			stream.removeListener("drain", onDrain);
			stream.removeListener("error", onError);
			stream.removeListener("close", onClose);
		};
		const onDrain = () => {
			cleanup();
			resolve();
		};
		const onError = (error: Error) => {
			cleanup();
			reject(error);
		};
		const onClose = () => {
			cleanup();
			reject(new Error("Dump stream closed before it drained"));
		};

		stream.once("drain", onDrain);
		stream.once("error", onError);
		stream.once("close", onClose);
	});
}

const DUMP_BATCH_SIZE = 1000;

function matchesProvenance(
	source: string,
	allowed: ReadonlySet<string> | undefined,
): boolean {
	return allowed === undefined || allowed.has(source);
}

function buildProvenanceSets(filter?: SourceExportProvenanceFilter): {
	tags?: ReadonlySet<string>;
	characters?: ReadonlySet<string>;
	ips?: ReadonlySet<string>;
} {
	if (!filter) {
		return {};
	}
	const fallback = filter.sources ? new Set(filter.sources) : undefined;
	return {
		tags: filter.tags ? new Set(filter.tags) : fallback,
		characters: filter.characters ? new Set(filter.characters) : fallback,
		ips: filter.ips ? new Set(filter.ips) : fallback,
	};
}

async function findMediaDumpBatch(
	where: {
		mediaSourceId: string;
		id?: { gt: string } | { in: string[] };
	},
	limit?: number,
): Promise<MediaListQueryItem[]> {
	return db.query.medias.findMany({
		where,
		...(limit !== undefined ? { limit } : {}),
		with: {
			generationInfo: true,
			urls: true,
			tags: { with: { tag: true } },
			authors: {
				with: { accounts: { orderBy: { createdAt: "asc", id: "asc" } } },
			},
			characters: {
				with: {
					character: { with: { ips: { columns: { name: true } } } },
				},
			},
			ips: { with: { ip: true } },
			projects: { with: { project: true } },
		},
		orderBy: { id: "asc" },
	});
}

async function collectSearchMediaIds(
	mediaSourceId: string,
	condition: SearchGroup,
): Promise<string[]> {
	const matchedIds = new Set<string>();
	let cursor: MediaSearchCursor | undefined;
	const seenCursors = new Set<string>();

	while (true) {
		const page = await MediaRepository.search(mediaSourceId, {
			condition,
			sort: "date",
			order: "asc",
			pagination: "cursor",
			limit: DUMP_BATCH_SIZE,
			offset: 0,
			...(cursor ? { cursor } : {}),
		});
		for (const item of page.media) {
			matchedIds.add(item.id);
		}
		if (!page.nextCursor || page.media.length === 0) {
			break;
		}
		const cursorKey = `${page.nextCursor.value ?? "null"}\0${page.nextCursor.id}`;
		if (seenCursors.has(cursorKey)) {
			throw new Error("Search export cursor did not advance");
		}
		seenCursors.add(cursorKey);
		cursor = page.nextCursor;
	}

	return Array.from(matchedIds).sort();
}

async function* iterateMediaDumpBatchItems(
	mediaList: MediaListQueryItem[],
	transform: (mediaList: Partial<MediaListQueryItem>[]) => MediaDumpItem[],
): AsyncGenerator<MediaDumpItem> {
	if (mediaList.length === 0) {
		return;
	}
	const archived = await exportRegions(mediaList.map((item) => item.id));
	for (const item of transform(mediaList)) {
		const archive = item.id ? archived.get(item.id) : undefined;
		yield archive ? { ...item, ...archive } : item;
	}
}

async function* iterateMediaDumpItemsByIds(
	mediaSourceId: string,
	mediaIds: string[],
	transform: (mediaList: Partial<MediaListQueryItem>[]) => MediaDumpItem[],
): AsyncGenerator<MediaDumpItem> {
	const uniqueSortedIds = Array.from(new Set(mediaIds)).sort();
	for (let i = 0; i < uniqueSortedIds.length; i += DUMP_BATCH_SIZE) {
		const chunk = uniqueSortedIds.slice(i, i + DUMP_BATCH_SIZE);
		const mediaList = await findMediaDumpBatch({
			mediaSourceId,
			id: { in: chunk },
		});
		yield* iterateMediaDumpBatchItems(mediaList, transform);
	}
}

async function* iterateMediaDumpItems(
	mediaSourceId: string,
	transform: (mediaList: Partial<MediaListQueryItem>[]) => MediaDumpItem[],
	scope?: SourceExportScope,
): AsyncGenerator<MediaDumpItem> {
	if (!scope || scope.type === "all") {
		let lastId: string | null = null;
		let hasMore = true;

		while (hasMore) {
			const mediaList = await findMediaDumpBatch(
				{
					mediaSourceId,
					...(lastId ? { id: { gt: lastId } } : {}),
				},
				DUMP_BATCH_SIZE,
			);

			if (mediaList.length < DUMP_BATCH_SIZE) {
				hasMore = false;
			}
			lastId = mediaList.at(-1)?.id ?? lastId;

			yield* iterateMediaDumpBatchItems(mediaList, transform);
		}
		return;
	}

	if (scope.type === "mediaIds") {
		yield* iterateMediaDumpItemsByIds(mediaSourceId, scope.mediaIds, transform);
		return;
	}

	if (scope.type === "search") {
		const matchedIds = await collectSearchMediaIds(
			mediaSourceId,
			scope.condition,
		);
		yield* iterateMediaDumpItemsByIds(mediaSourceId, matchedIds, transform);
		return;
	}

	const exhaustive: never = scope;
	throw new Error(`Unsupported export scope: ${String(exhaustive)}`);
}

async function writeNdjsonDump(
	mediaSourceId: string,
	outputPath: string,
	imagePathsPath: string,
	transform: (mediaList: Partial<MediaListQueryItem>[]) => MediaDumpItem[],
	scope?: SourceExportScope,
): Promise<void> {
	const output = createWriteStream(outputPath);
	const imagePaths = createWriteStream(imagePathsPath);
	let streamError: Error | undefined;
	const onOutputError = (error: Error) => {
		streamError ??= error;
	};
	output.on("error", onOutputError);
	imagePaths.on("error", onOutputError);
	try {
		for await (const item of iterateMediaDumpItems(
			mediaSourceId,
			transform,
			scope,
		)) {
			if (streamError) {
				throw streamError;
			}
			await writeWithBackpressure(output, `${JSON.stringify(item)}\n`);
			if (item.filePath) {
				await writeWithBackpressure(imagePaths, `${item.filePath}\0`);
			}
		}
		if (streamError) {
			throw streamError;
		}
		output.end();
		imagePaths.end();
		await Promise.all([finished(output), finished(imagePaths)]);
	} catch (error) {
		output.destroy();
		imagePaths.destroy();
		throw error;
	} finally {
		output.removeListener("error", onOutputError);
		imagePaths.removeListener("error", onOutputError);
	}
}

async function* iterateImagePaths(inputPath: string): AsyncGenerator<string> {
	const input = createReadStream(inputPath, { encoding: "utf8" });
	let pending = "";

	try {
		for await (const chunk of input) {
			pending += chunk;
			let delimiterIndex = pending.indexOf("\0");
			while (delimiterIndex !== -1) {
				yield pending.slice(0, delimiterIndex);
				pending = pending.slice(delimiterIndex + 1);
				delimiterIndex = pending.indexOf("\0");
			}
		}
		if (pending) {
			throw new Error("Incomplete image path manifest");
		}
	} finally {
		input.destroy();
	}
}

function normalizeArchiveEntryName(name: string): string {
	return name.replaceAll("\\", "/").replace(/\/+/g, "/");
}

async function appendTarEntry(
	archive: Pack,
	name: string,
	source: Readable,
	stats: Stats,
): Promise<void> {
	try {
		await pipeline(
			source,
			archive.entry({
				name: normalizeArchiveEntryName(name),
				size: stats.size,
				mode: stats.mode & 0o7777,
				mtime: stats.mtime,
			}),
		);
	} finally {
		source.destroy();
	}
}

async function extractBackupTar(tarFilePath: string, directory: string) {
	const archive = extract();
	let pendingEntry: Promise<void> | undefined;
	archive.on("entry", (header, source, next) => {
		pendingEntry = (async () => {
			const name = normalizeArchiveEntryName(header.name);
			validateRelativePath(name);
			if (
				!name ||
				path.win32.parse(name).root ||
				name.split("/").includes("..")
			) {
				throw new Error(`Invalid path in backup: ${header.name}`);
			}
			const target = path.join(directory, name);
			if (header.type === "directory") {
				await fs.mkdir(target, { recursive: true });
				return;
			}
			if (header.type !== "file") {
				throw new Error(`Unsupported TAR entry type: ${header.type}`);
			}
			await fs.mkdir(path.dirname(target), { recursive: true });
			await pipeline(source, createWriteStream(target, { flags: "wx" }));
		})();
		void pendingEntry.then(() => next(), next);
	});
	try {
		await pipeline(createReadStream(tarFilePath), archive);
	} finally {
		// Let an active filesystem operation settle before the caller removes staging.
		await pendingEntry?.catch(() => {});
	}
}

// Validate the whole manifest before replacing even one destination file.
// A metadata-only archive needs its originals to exist at the destination.
async function verifyTarOriginals(
	manifest: string,
	directory: string,
	includesOriginals: boolean,
) {
	const input = createReadStream(manifest);
	const lines = createInterface({ input, crlfDelay: Infinity });
	try {
		for await (const line of lines) {
			if (!line.trim()) continue;
			const { filePath, fileName } = mediaDumpItemSchema.assert(
				JSON.parse(line),
			);
			if (!filePath || !fileName)
				throw new Error("Missing media path or filename in TAR manifest");
			const relative = includesOriginals
				? normalizeArchiveEntryName(filePath)
				: filePath;
			validateRelativePath(relative);
			if (path.win32.parse(relative).root || relative.split("/").includes(".."))
				throw new Error("Invalid TAR media path");
			const file = await fs.stat(path.join(directory, relative), {
				throwIfNoEntry: false,
			});
			if (!file?.isFile())
				throw new Error(`Missing original in TAR restore: ${relative}`);
		}
	} finally {
		lines.close();
		input.destroy();
	}
}

/**
 * Service for handling media source backups, restoration, and imports.
 */
export const BackupService = {
	/**
	 * Finds a local media source that contains the given relative file path.
	 * Used for determining if an import item should be restored or downloaded.
	 */
	async findMediaSourceForFile(filePath: string): Promise<string | null> {
		try {
			validateRelativePath(filePath);
		} catch {
			return null;
		}

		const localSources = await db.query.mediaSources.findMany({
			where: { type: "local" },
		});

		for (const source of localSources) {
			const parsed = localConnectionSchema(source.connectionInfo);
			if (parsed instanceof type.errors) {
				continue;
			}
			const fullPath = path.join(parsed.path, filePath);

			try {
				await fs.access(fullPath);
				return source.id;
			} catch {
				// File does not exist in this source, continue
			}
		}

		return null;
	},

	// ... (restoreSource)

	/**
	 * Restores media metadata from a JSON dump.
	 * Optimized with Bulk Operations.
	 */
	async restoreSource(mediaSourceId: string, items: unknown[], job?: Job) {
		const mediaSource = await db.query.mediaSources.findFirst({
			where: { id: mediaSourceId },
		});

		if (!mediaSource) {
			throw new Error("Media source not found");
		}

		// Cast items to MediaDumpItem[] essentially, but validation happens inside filter
		const { validItems, skippedCount, errorMessages } =
			await this._filterValidItems(items, mediaSource);

		if (validItems.length === 0) {
			return {
				processed: 0,
				skipped: skippedCount,
				errors: errorMessages,
			};
		}

		const warnings = new Set<string>();
		const restore = async (tx: BackupDbClient, nativeTx?: TransactionSQL) => {
			if (job) await lockCurrentJob(tx, job);
			const { tagMap, authorMap, projectMap, ipMap, charMap, regionAuthorIds } =
				await this._restoreMasterData(validItems, tx, warnings);

			const mediaPathToId = await this._restoreMediaRecords(
				mediaSourceId,
				validItems,
				tx,
			);

			await this._restoreRelations(
				{
					validItems,
					mediaPathToId,
					tagMap,
					authorMap,
					projectMap,
					ipMap,
					charMap,
				},
				tx,
				nativeTx,
			);
			for (const item of validItems) {
				const mediaId = mediaPathToId.get(item.filePath ?? "");
				if (mediaId && (item.regions?.length || item.regionReview))
					await restoreRegions(
						tx,
						mediaId,
						item,
						tagMap,
						regionAuthorIds,
						warnings,
					);
			}
			if (job) await lockCurrentJob(tx, job);
		};

		const client = db.$client;
		if (client instanceof SQL) {
			// Bind Drizzle to the native transaction so COPY and all other writes
			// share the same connection and roll back together.
			await client.begin((tx) => restore(createBunSqlDatabase(tx), tx));
		} else {
			await db.transaction(restore);
		}

		sourceMediaCountsCache.clear();
		invalidateLibraryReads();

		// Bulk imports may only consume the counts, so also report recoverable omissions here.
		if (warnings.size)
			logger.warn(
				{ mediaSourceId, warnings: [...warnings] },
				"Unresolved region links after restore",
			);

		// Thumbnail generation is intentionally not part of restore. Restoring a
		// large dump must not start one processMedia job per item while the import
		// transaction is still competing for CPU, disk, and the jobs table. Callers
		// can use the dedicated thumbnail-generation workflow after the import.

		return {
			processed: validItems.length,
			...(warnings.size ? { warnings: [...warnings] } : {}),
			skipped: skippedCount,
			errors: errorMessages,
		};
	},

	async _filterValidItems(
		items: unknown[],
		mediaSource: { type: string; connectionInfo: unknown },
	) {
		const parsedConnection = localConnectionSchema(mediaSource.connectionInfo);
		const basePath =
			parsedConnection instanceof type.errors ? "" : parsedConnection.path;
		const isLocal = mediaSource.type === "local";

		const validItems: MediaDumpItem[] = [];
		const errorMessages: string[] = [];
		let skippedCount = 0;

		for (const item of items) {
			// ArkType Validation
			const result = mediaDumpItemSchema(item);
			if (result instanceof type.errors) {
				skippedCount++;
				errorMessages.push(`Validation failed: ${result.summary}`);
				continue;
			}

			const validItem = result;

			// Ensure filePath and fileName
			if (!(validItem.filePath && validItem.fileName)) {
				skippedCount++;
				continue;
			}

			try {
				validateRelativePath(validItem.filePath);
			} catch (e) {
				skippedCount++;
				errorMessages.push(getErrorMessage(e));
				continue;
			}

			if (isLocal && basePath) {
				const fullPath = path.join(basePath, validItem.filePath);
				try {
					await fs.access(fullPath);
				} catch {
					skippedCount++;
					continue;
				}
			}
			validItems.push(validItem);
		}
		return { validItems, skippedCount, errorMessages };
	},

	async _restoreMasterData(
		validItems: MediaDumpItem[],
		_tx: BackupDbClient,
		warnings: Set<string>,
	) {
		const tagNames = new Set<string>();
		const authorData = new Map<string, NewAuthor>();
		const regionAuthorKeys = new Map<string, string>();
		const archivedAuthors = new Map<string, string>();
		const projectNames = new Set<string>();
		const charNames = new Set<string>();
		const ipNames = new Set<string>();

		for (const item of validItems) {
			for (const region of item.regions ?? [])
				for (const link of region.links) {
					if (link.kind === "tag") tagNames.add(link.name);
					if (
						link.kind === "author" &&
						!link.accounts?.length &&
						item.authors?.some(
							(author) => !author.id && author.name === link.name,
						)
					) {
						warnings.add(
							`Missing media author identity for legacy region author ${link.id}. Check the restored attribution.`,
						);
					}
					if (link.kind === "author" && link.accounts?.length) {
						const input = { name: link.name, accounts: link.accounts };
						const key = authorRestoreKey(input);
						authorData.set(key, input);
						regionAuthorKeys.set(link.id, key);
					}
				}
			if (item.tags) {
				for (const t of item.tags) {
					if (t.name) {
						tagNames.add(t.name);
					}
				}
			}
			if (item.authors) {
				for (const a of item.authors) {
					if (a.name) {
						const key = authorRestoreKey(a);
						if (a.id && key.startsWith("archive:")) {
							archivedAuthors.set(a.id, a.name);
						} else authorData.set(key, a);
					}
				}
			}
			if (item.projects) {
				for (const p of item.projects) {
					if (p.name) {
						projectNames.add(p.name);
					}
				}
			}
			if (item.characters) {
				for (const c of item.characters) {
					if (c.name) {
						charNames.add(c.name);
					}
					if (c.linkedIps && Array.isArray(c.linkedIps)) {
						for (const ipName of c.linkedIps) {
							if (ipName) {
								ipNames.add(ipName);
							}
						}
					}
				}
			}
			if (item.ips) {
				for (const i of item.ips) {
					if (i.name) {
						ipNames.add(i.name);
					}
				}
			}
		}

		const executor = getExecutor(_tx);
		if (tagNames.size > 0) await lockTagNames(executor, true);
		const redirects = await resolveTagNameRedirects(executor, [...tagNames]);
		const tagMap = await this._ensureMasterData(
			tags,
			tags.id,
			tags.name,
			new Set([...tagNames].filter((name) => !redirects.has(name))),
			{
				source: "restored",
			},
			_tx,
		);
		for (const [oldName, target] of redirects) tagMap.set(oldName, target.id);
		const authorInputs = [...authorData.values()];
		const authorMap = new Map<string, string>();
		// Media and legacy region links share archive UUIDs. Never match an
		// accountless author to an unrelated identity with the same display name.
		if (archivedAuthors.size) {
			await executor
				.insert(authors)
				.values([...archivedAuthors].map(([id, name]) => ({ id, name })))
				.onConflictDoNothing();
			for (const id of archivedAuthors.keys())
				authorMap.set(`archive:${id}`, id);
		}
		const validAuthorInputs = authorInputs.filter(
			(input) => input.name.trim().length > 0,
		);
		if (validAuthorInputs.length) {
			const { services } = await import("../service-registry");
			const restoredAuthors = await services
				.getAuthorRepository()
				.findOrCreateBulk(validAuthorInputs, _tx);
			for (const [index, input] of validAuthorInputs.entries()) {
				const authorId = restoredAuthors[index]?.id;
				if (!authorId) continue;
				authorMap.set(authorRestoreKey(input), authorId);
				if (!authorMap.has(`name:${input.name}`)) {
					authorMap.set(`name:${input.name}`, authorId);
				}
			}
		}
		const regionAuthorIds = new Map<string, string>();
		for (const [id, key] of regionAuthorKeys) {
			const restored = authorMap.get(key);
			if (restored) regionAuthorIds.set(id, restored);
		}
		const projectMap = await this._ensureMasterData(
			projects,
			projects.id,
			projects.name,
			projectNames,
			{ description: "" },
			_tx,
		);
		const ipMap = await this._ensureMasterData(
			ips,
			ips.id,
			ips.name,
			ipNames,
			{
				description: "",
				source: "restored",
			},
			_tx,
		);
		const charMap = await this._ensureMasterData(
			characters,
			characters.id,
			characters.name,
			charNames,
			{ description: "", source: "restored" },
			_tx,
		);

		return { tagMap, authorMap, projectMap, ipMap, charMap, regionAuthorIds };
	},

	async _restoreMediaRecords(
		mediaSourceId: string,
		validItems: MediaDumpItem[],
		_tx?: BackupDbClient,
	): Promise<Map<string, string>> {
		const d = _tx ?? db;
		const mediaValues = validItems.map((item) => ({
			mediaSourceId,
			filePath: item.filePath ?? "",
			fileName: item.fileName ?? "",
			description: item.description || null,
			width: item.width ?? 0,
			height: item.height ?? 0,
			fileSize: item.fileSize || 0,
			mediaType: item.mediaType ?? ("image" as const),
			createdAt: item.createdAt ? new Date(item.createdAt) : new Date(),
			modifiedAt: item.modifiedAt ? new Date(item.modifiedAt) : new Date(),
			indexedAt: item.indexedAt ?? new Date(),
			status: "active" as const,
		}));

		// Batch insert is limited by parameter count, so we might need chunking if validItems is huge
		// Assuming reasonable size or caller handles chunking. For safety, let's chunk.
		const ChunkSize = 1000;
		const mediaPathToId = new Map<string, string>();
		for (let i = 0; i < mediaValues.length; i += ChunkSize) {
			const chunk = mediaValues.slice(i, i + ChunkSize);
			// The image fallback applies only to new rows from older dumps without a type.
			const typedPaths = validItems
				.slice(i, i + ChunkSize)
				.flatMap((item) =>
					item.mediaType === undefined ? [] : [item.filePath ?? ""],
				);
			const restoredRows = await d
				.insert(medias)
				.values(chunk)
				.onConflictDoUpdate({
					target: [medias.mediaSourceId, medias.filePath],
					set: {
						description: sql`excluded.description`,
						modifiedAt: sql`excluded.modified_at`,
						createdAt: sql`excluded.created_at`,
						indexedAt: sql`least(${medias.indexedAt}, excluded.indexed_at)`,
						width: sql`excluded.width`,
						height: sql`excluded.height`,
						fileSize: sql`excluded.file_size`,
						...(typedPaths.length > 0 && {
							mediaType:
								typedPaths.length === chunk.length
									? sql`excluded.media_type`
									: sql`case when ${inArray(sql`excluded.file_path`, typedPaths)} then excluded.media_type else ${medias.mediaType} end`,
						}),
					},
				})
				.returning({ id: medias.id, filePath: medias.filePath });

			for (const row of restoredRows) {
				mediaPathToId.set(row.filePath, row.id);
			}
		}

		if (validItems.length > 0 && mediaPathToId.size === 0) {
			logger.warn(
				{ mediaSourceId, validItemCount: validItems.length },
				"_restoreMediaRecords returned no rows — relations will be skipped",
			);
		}

		return mediaPathToId;
	},

	async _restoreRelations(
		{
			validItems,
			mediaPathToId,
			tagMap,
			authorMap,
			projectMap,
			ipMap,
			charMap,
		}: {
			validItems: MediaDumpItem[];
			mediaPathToId: Map<string, string>;
			tagMap: Map<string, string>;
			authorMap: Map<string, string>;
			projectMap: Map<string, string>;
			ipMap: Map<string, string>;
			charMap: Map<string, string>;
		},
		_tx?: BackupDbClient,
		nativeTx?: TransactionSQL,
	) {
		const d = _tx ?? db;
		const mediaTagsData: BackupMediaTagRow[] = [];
		const mediaAuthorsData: (typeof mediaAuthors.$inferInsert)[] = [];
		const mediaProjectsData: (typeof mediaProjects.$inferInsert)[] = [];
		const mediaCharsData: (typeof mediaCharacters.$inferInsert)[] = [];
		const characterIpsData: (typeof characterIps.$inferInsert)[] = [];
		const mediaIpsData: (typeof mediaIps.$inferInsert)[] = [];
		const mediaUrlsData: (typeof mediaUrls.$inferInsert)[] = [];
		const mediaGenInfoData: (typeof mediaGenerationInfo.$inferInsert)[] = [];
		// Track unique (mediaId, ipId) pairs to prevent duplicates
		const seenMediaIps = new Set<string>();

		for (const item of validItems) {
			if (!item.filePath) {
				continue;
			}
			const mediaId = mediaPathToId.get(item.filePath);
			if (!mediaId) {
				continue;
			}

			if (item.tags) {
				for (const t of item.tags) {
					const tagId = t.name ? tagMap.get(t.name) : undefined;
					if (tagId) {
						mediaTagsData.push({
							mediaId,
							tagId,
							tagType: t.type === "negative" ? "negative" : "positive",
							confidence: t.confidence ?? null,
							source: t.source || "restored",
						});
					}
				}
			}

			if (item.authors) {
				for (const a of item.authors) {
					const authorId = a.name
						? authorMap.get(authorRestoreKey(a))
						: undefined;
					if (authorId) {
						mediaAuthorsData.push({ mediaId, authorId });
					}
				}
			}

			if (item.projects) {
				for (const p of item.projects) {
					const projectId = p.name ? projectMap.get(p.name) : undefined;
					if (projectId) {
						mediaProjectsData.push({ mediaId, projectId });
					}
				}
			}

			if (item.ips) {
				for (const i of item.ips) {
					const ipId = i.name ? ipMap.get(i.name) : undefined;
					if (ipId) {
						const key = `${mediaId}:${ipId}`;
						if (!seenMediaIps.has(key)) {
							mediaIpsData.push({
								mediaId,
								ipId,
								confidence: i.confidence ?? null,
								source: i.source || "restored",
							});
							seenMediaIps.add(key);
						}
					}
				}
			}

			// Collect media IP names for character-IP inference
			const mediaIpNames = item.ips?.map((i) => i.name).filter(Boolean) || [];

			if (item.characters) {
				for (const c of item.characters) {
					const charId = c.name ? charMap.get(c.name) : undefined;
					if (charId) {
						mediaCharsData.push({
							mediaId,
							characterId: charId,
							confidence: c.confidence ?? null,
							source: c.source || "restored",
						});

						// Determine which IPs to link to this character
						// Priority: 1) linkedIps from JSON, 2) infer from media's IPs
						const ipNamesToLink =
							c.linkedIps &&
							Array.isArray(c.linkedIps) &&
							c.linkedIps.length > 0
								? c.linkedIps
								: mediaIpNames;

						for (const ipName of ipNamesToLink) {
							const ipId = ipName ? ipMap.get(ipName) : undefined;
							if (ipId) {
								characterIpsData.push({
									characterId: charId,
									ipId,
									source: "restored",
								});
							}
						}
					}
				}
			}

			if (item.sourceUrls) {
				for (const url of item.sourceUrls) {
					mediaUrlsData.push({ mediaId, url });
				}
			}

			if (item.generationInfo) {
				const info = item.generationInfo;
				mediaGenInfoData.push({
					mediaId,
					...info,
				});
			}
		}

		const mediaIds = Array.from(mediaPathToId.values());

		// Delete existing relations in chunks to avoid PGlite parameter limits
		if (mediaIds.length > 0) {
			const DeleteChunkSize = 1_000;
			for (let i = 0; i < mediaIds.length; i += DeleteChunkSize) {
				const chunk = mediaIds.slice(i, i + DeleteChunkSize);
				await d.delete(mediaTags).where(inArray(mediaTags.mediaId, chunk));
				await d
					.delete(mediaAuthors)
					.where(inArray(mediaAuthors.mediaId, chunk));
				await d
					.delete(mediaProjects)
					.where(inArray(mediaProjects.mediaId, chunk));
				await d
					.delete(mediaCharacters)
					.where(inArray(mediaCharacters.mediaId, chunk));
				await d.delete(mediaIps).where(inArray(mediaIps.mediaId, chunk));
				await d.delete(mediaUrls).where(inArray(mediaUrls.mediaId, chunk));
				await d
					.delete(mediaGenerationInfo)
					.where(inArray(mediaGenerationInfo.mediaId, chunk));
			}
		}

		function* insertChunks<T>(table: PgTable, data: T[]) {
			const batchSize = 1_000;
			for (let i = 0; i < data.length; i += batchSize) {
				yield d
					.insert(table)
					.values(data.slice(i, i + batchSize))
					.onConflictDoNothing();
			}
		}

		function* relationInserts() {
			if (!nativeTx) {
				yield* insertChunks(mediaTags, mediaTagsData);
			}
			yield* insertChunks(mediaAuthors, mediaAuthorsData);
			yield* insertChunks(mediaProjects, mediaProjectsData);
			yield* insertChunks(mediaCharacters, mediaCharsData);
			yield* insertChunks(characterIps, characterIpsData);
			yield* insertChunks(mediaIps, mediaIpsData);
			yield* insertChunks(mediaUrls, mediaUrlsData);
			yield* insertChunks(mediaGenerationInfo, mediaGenInfoData);
		}

		if (nativeTx) {
			if (mediaTagsData.length) {
				await copyBackupMediaTags(nativeTx, mediaTagsData);
			}
			// Await the lazy Drizzle queries together on this transaction's connection.
			await Promise.all(relationInserts());
		} else {
			for (const insert of relationInserts()) {
				await insert;
			}
		}
	},

	async _ensureMasterData(
		table: PgTable,
		idColumn: PgColumn,
		nameColumn: PgColumn,
		names: Set<string>,
		defaults: Record<string, JsonValue>,
		_tx?: BackupDbClient,
	): Promise<Map<string, string>> {
		const d = _tx ?? db;
		const nameList = Array.from(names);
		if (nameList.length === 0) {
			return new Map();
		}

		// Bulk Insert
		await d
			.insert(table)
			.values(nameList.map((name) => ({ name, ...defaults })))
			.onConflictDoNothing();

		// Fetch IDs
		const records = (await d
			.select({ id: idColumn, name: nameColumn })
			.from(table)
			.where(inArray(nameColumn, nameList))) as { id: string; name: string }[];

		return new Map(records.map((r) => [r.name, r.id]));
	},

	/**
	 * Imports media data from an NDJSON file.
	 */
	async importSourceNdjson(
		mediaSourceId: string,
		ndjsonFilePath: string,
		job?: Job,
	) {
		const fsSync = await import("node:fs");

		if (!fsSync.existsSync(ndjsonFilePath)) {
			return {
				importedCount: 0,
				skippedCount: 0,
				errors: ["dump.ndjson not found"],
			};
		}

		const fileStream = fsSync.createReadStream(ndjsonFilePath);
		const rl = createInterface({
			input: fileStream,
			crlfDelay: Infinity,
		});

		let batch: unknown[] = [];
		let totalProcessed = 0;
		let totalSkipped = 0;
		const allErrors: string[] = [];
		const warnings = new Set<string>();

		const flushBatch = async () => {
			if (batch.length === 0) return;
			const result = await this.restoreSource(mediaSourceId, batch, job);
			totalProcessed += result.processed;
			totalSkipped += result.skipped;
			allErrors.push(...result.errors);
			for (const warning of result.warnings ?? []) warnings.add(warning);
			batch = [];
		};

		try {
			for await (const line of rl) {
				if (!line.trim()) continue;
				try {
					const item: unknown = JSON.parse(line);
					batch.push(item);
				} catch (e) {
					allErrors.push(`Failed to parse line: ${getErrorMessage(e)}`);
				}
				if (batch.length >= 2000) await flushBatch();
			}
			await flushBatch();
		} finally {
			rl.close();
			fileStream.destroy();
		}

		return {
			importedCount: totalProcessed,
			skippedCount: totalSkipped,
			errors: allErrors,
			...(warnings.size ? { warnings: [...warnings] } : {}),
		};
	},

	async importSourceTar(mediaSourceId: string, tarFilePath: string, job?: Job) {
		const mediaSource = await db.query.mediaSources.findFirst({
			where: { id: mediaSourceId },
		});

		if (!mediaSource) {
			throw new Error("Media source not found");
		}

		const extractRoot = path.resolve(".cache", "import-restore");
		await fs.mkdir(extractRoot, { recursive: true });
		const extractDir = await fs.mkdtemp(path.join(extractRoot, "restore-"));

		try {
			const imagesDir = path.join(extractDir, "images");
			await extractBackupTar(tarFilePath, extractDir);
			const ndjsonPath = path.join(extractDir, "dump.ndjson");
			if (!(await fs.stat(ndjsonPath)).isFile()) {
				throw new Error("Expected dump.ndjson to be a regular file");
			}

			const driver = getDriver(mediaSource);
			const includesOriginals =
				(await fs.stat(imagesDir, { throwIfNoEntry: false }))?.isDirectory() ??
				false;
			await verifyTarOriginals(
				ndjsonPath,
				includesOriginals
					? imagesDir
					: localConnectionSchema.assert(mediaSource.connectionInfo).path,
				includesOriginals,
			);

			const restoreImagesRecursive = async (
				dir: string,
				currentRelative: string = "",
			) => {
				for await (const entry of await fs.opendir(dir)) {
					const fullPath = path.join(dir, entry.name);
					const relPath = path.join(currentRelative, entry.name);
					if (entry.isDirectory()) {
						await restoreImagesRecursive(fullPath, relPath);
					} else {
						const bytes = await fs.readFile(fullPath);
						if (job)
							await driver.put(relPath, bytes, (rename) =>
								db.transaction(async (tx) => {
									await lockCurrentJob(tx, job);
									await rename();
								}),
							);
						else await driver.put(relPath, bytes);
					}
				}
			};

			if (includesOriginals) await restoreImagesRecursive(imagesDir);

			const restoreResult = await this.importSourceNdjson(
				mediaSourceId,
				ndjsonPath,
				job,
			);

			if (restoreResult.skippedCount || restoreResult.errors.length)
				throw new Error(
					`Incomplete TAR restore: ${restoreResult.skippedCount} skipped, ${restoreResult.errors.length} errors`,
				);
			return {
				success: true,
				includesOriginals,
				importedCount: restoreResult.importedCount,
				skippedCount: restoreResult.skippedCount,
				errors: restoreResult.errors,
				...(restoreResult.warnings ? { warnings: restoreResult.warnings } : {}),
				message: `Successfully imported ${restoreResult.importedCount} items (Skipped: ${restoreResult.skippedCount})`,
			};
		} finally {
			await fs.rm(extractDir, { recursive: true, force: true }).catch(() => {});
		}
	},

	/**
	 * Streams a media source backup as NDJSON or TAR.
	 */
	async createDump(
		mediaSourceId: string,
		mode: "ndjson" | "tar" = "ndjson",
		options?: {
			includeImages?: boolean;
			jobId?: string;
			scope?: SourceExportScope;
			provenance?: SourceExportProvenanceFilter;
		},
	) {
		// 1. Fetch Media Source Info (needed for Driver)
		const mediaSource = await db.query.mediaSources.findFirst({
			where: { id: mediaSourceId },
		});

		if (!mediaSource) {
			throw new Error("Media Source not found");
		}

		const transform = (list: Partial<MediaListQueryItem>[]) =>
			this._transformMediaList(list, options?.provenance);

		if (mode === "ndjson") {
			const { PassThrough } = await import("node:stream");
			const passThrough = new PassThrough();

			void (async () => {
				try {
					for await (const item of iterateMediaDumpItems(
						mediaSourceId,
						transform,
						options?.scope,
					)) {
						await writeWithBackpressure(
							passThrough,
							`${JSON.stringify(item)}\n`,
						);
					}
					passThrough.end();
				} catch (err) {
					logger.error({ err }, "Error generating NDJSON dump");
					passThrough.destroy(
						err instanceof Error ? err : new Error(String(err)),
					);
				}
			})();

			return nodeStreamToWebReadable(passThrough);
		}

		if (mode === "tar") {
			const driver = getDriver(mediaSource);
			const { PassThrough } = await import("node:stream");

			const passThrough = new PassThrough();
			const archive = pack();
			// Pipeline forwards errors and cancellation to both streams.
			void pipeline(archive, passThrough).catch(() => {});

			void (async () => {
				let stagingDirectory: string | undefined;
				try {
					await fs.mkdir(TarStagingDirectory, { recursive: true });
					const stagingPrefix = options?.jobId
						? `${options.jobId}-export-`
						: "export-";
					stagingDirectory = await fs.mkdtemp(
						path.join(TarStagingDirectory, stagingPrefix),
					);
					const ndjsonPath = path.join(stagingDirectory, "dump.ndjson");
					const imagePathsPath = path.join(stagingDirectory, "image-paths");
					await writeNdjsonDump(
						mediaSourceId,
						ndjsonPath,
						imagePathsPath,
						transform,
						options?.scope,
					);

					const ndjsonStats = await fs.stat(ndjsonPath);
					await appendTarEntry(
						archive,
						"dump.ndjson",
						createReadStream(ndjsonPath),
						ndjsonStats,
					);

					const includeImages = options?.includeImages ?? false;
					if (includeImages) {
						// Keep the mode explicit even for an empty source.
						archive.entry({ name: "images/", type: "directory" });
						for await (const filePath of iterateImagePaths(imagePathsPath)) {
							const file = await driver.getStream(filePath);
							await appendTarEntry(
								archive,
								`images/${filePath}`,
								file.stream,
								file.stats,
							);
						}
					}

					archive.finalize();
				} catch (err) {
					logger.error({ err }, "Error generating TAR dump");
					const error = err instanceof Error ? err : new Error(String(err));
					archive.destroy(error);
				} finally {
					if (stagingDirectory) {
						await fs
							.rm(stagingDirectory, { recursive: true, force: true })
							.catch(() => {});
					}
				}
			})();

			return nodeStreamToWebReadable(passThrough);
		}

		throw new Error(`Unsupported dump mode: ${String(mode)}`);
	},

	// Helper to transform media list to dump format
	_transformMediaList(
		mediaList: Partial<MediaListQueryItem>[],
		provenanceFilter?: SourceExportProvenanceFilter,
	): MediaDumpItem[] {
		const allowed = buildProvenanceSets(provenanceFilter);
		return mediaList.map((media) => {
			// Extract tags
			const simpleTags = (media.tags || [])
				.filter((mt) => matchesProvenance(mt.source || "", allowed.tags))
				.map((mt) => ({
					name: mt.tag?.name || "",
					type:
						mt.tagType === "positive"
							? ("positive" as const)
							: mt.tagType === "negative"
								? ("negative" as const)
								: undefined,
					confidence: mt.confidence ?? null,
					source: mt.source || "",
				}));

			// Extract authors
			const simpleAuthors = (media.authors || []).map((author) => {
				const accounts = author.accounts ?? [];
				const account = accounts[0];
				return {
					id: author.id,
					name: author.name,
					accountId: account?.accountId ?? null,
					platform: account?.platform ?? undefined,
					remoteId: account?.remoteId,
					profileUrl: account?.profileUrl,
					observedAt: account?.observedAt ?? undefined,
					accounts: accounts.map((external) => ({
						platform: external.platform,
						accountId: external.accountId,
						remoteId: external.remoteId ?? null,
						displayName: external.displayName ?? null,
						profileUrl: external.profileUrl ?? null,
						observedAt: external.observedAt ?? null,
					})),
				};
			});

			// Extract characters
			const simpleCharacters = (media.characters || [])
				.filter((mc) => matchesProvenance(mc.source || "", allowed.characters))
				.map((mc) => ({
					name: mc.character?.name || "",
					description: mc.character?.description ?? null,
					confidence: mc.confidence ?? null,
					linkedIps:
						mc.character?.ips?.map((ip) => ip.name).filter(Boolean) ?? [],
					source: mc.source || "",
				}));

			// Extract IPs
			const simpleIps = (media.ips || [])
				.filter((mi) => matchesProvenance(mi.source || "", allowed.ips))
				.map((mi) => ({
					name: mi.ip?.name || "",
					description: mi.ip?.description ?? null,
					confidence: mi.confidence ?? null,
					source: mi.source || "",
				}));

			// Extract Projects
			const simpleProjects = (media.projects || []).map((mp) => ({
				name: mp.project?.name || "",
				description: mp.project?.description ?? null,
			}));

			// Extract source URLs
			const sourceUrls = (media.urls || [])
				.map((u) => u.url || "")
				.filter(Boolean);

			return {
				id: media.id,
				filePath: media.filePath,
				fileName: media.fileName,
				description: media.description ?? undefined,
				width: media.width ?? undefined,
				height: media.height ?? undefined,
				fileSize: media.fileSize ?? undefined,
				mediaType:
					media.mediaType === "image" ||
					media.mediaType === "video" ||
					media.mediaType === "audio"
						? media.mediaType
						: undefined,
				createdAt: media.createdAt ? new Date(media.createdAt) : undefined,
				modifiedAt: media.modifiedAt ? new Date(media.modifiedAt) : undefined,
				indexedAt: media.indexedAt ? new Date(media.indexedAt) : undefined,

				// Essential metadata
				sourceUrls,

				// AI Generation Info
				generationInfo: media.generationInfo
					? {
							prompt: media.generationInfo.prompt ?? undefined,
							negativePrompt: media.generationInfo.negativePrompt ?? undefined,
							modelName: media.generationInfo.modelName || undefined,
							seed: media.generationInfo.seed ?? undefined,
							steps: media.generationInfo.steps ?? undefined,
							cfgScale: media.generationInfo.cfgScale ?? undefined,
							aiGenerated: media.generationInfo.aiGenerated ?? undefined,
							workflow: media.generationInfo.workflow ?? undefined,
							metadata: media.generationInfo.metadata ?? undefined,
						}
					: null,

				tags: simpleTags,
				authors: simpleAuthors,
				characters: simpleCharacters,
				ips: simpleIps,
				projects: simpleProjects,
			};
		});
	},
};
