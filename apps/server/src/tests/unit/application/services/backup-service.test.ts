import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { MediaDumpItem } from "@solid-imager/core/media";
import type { TransactionSQL } from "bun";
import { QueryPromise } from "drizzle-orm";
import { pack } from "tar-stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@solid-imager/backend/db";
import { copyBackupMediaTags } from "@solid-imager/backend/db/backup-media-tags";
import {
	mediaCharacters,
	mediaIps,
	mediaProjects,
	mediaTags,
} from "@solid-imager/db/schema";
import { BackupService } from "@solid-imager/backend/services/backup-service";

const {
	mockValues,
	mockDelete,
	mockFindMany,
	mockFindSource,
	mockGetStream,
	mockPut,
	mockTxDelete,
} = vi.hoisted(() => {
	const mkTxDelete = vi.fn(() => ({
		where: vi.fn(),
	}));
	return {
		mockValues: vi.fn(() => ({
			onConflictDoNothing: vi.fn(),
			onConflictDoUpdate: vi.fn(),
		})),
		mockDelete: vi.fn(() => ({
			where: vi.fn(),
		})),
		mockFindMany: vi.fn(),
		mockFindSource: vi.fn(),
		mockGetStream: vi.fn(),
		mockPut: vi.fn(),
		mockTxDelete: mkTxDelete,
	};
});

vi.mock("@solid-imager/backend/db", () => ({
	db: {
		query: {
			medias: {
				findMany: mockFindMany,
				findFirst: vi.fn(),
			},
			mediaSources: {
				findFirst: mockFindSource,
			},
		},
		insert: vi.fn(() => ({
			values: mockValues,
		})),
		delete: mockDelete,
		select: vi.fn(() => ({
			from: () => ({
				innerJoin: vi.fn().mockReturnThis(),
				where: async () => [],
			}),
		})),
		transaction: vi.fn(async (cb: any) =>
			cb({
				query: {
					medias: {
						findMany: mockFindMany,
						findFirst: vi.fn(),
					},
					mediaSources: {
						findFirst: vi.fn(),
					},
				},
				insert: vi.fn(() => ({
					values: mockValues,
				})),
				delete: mockTxDelete,
				select: vi.fn(() => ({
					from: vi.fn(() => ({
						where: vi.fn(),
					})),
				})),
				update: vi.fn(() => ({
					set: vi.fn(() => ({
						where: vi.fn(),
					})),
				})),
			}),
		),
	},
}));

vi.mock("@solid-imager/backend/storage/factory", () => ({
	getDriver: () => ({ getStream: mockGetStream, put: mockPut }),
}));

vi.mock("@solid-imager/backend/db/backup-media-tags", () => ({
	copyBackupMediaTags: vi.fn(),
}));

function readTarEntry(archive: Buffer, entryName: string): string {
	let offset = 0;
	while (offset + 512 <= archive.length) {
		const header = archive.subarray(offset, offset + 512);
		const name = header.toString("utf8", 0, 100).replace(/\0.*$/, "");
		if (!name) {
			break;
		}
		const size = Number.parseInt(
			header.toString("ascii", 124, 136).replace(/\0.*$/, "").trim(),
			8,
		);
		const bodyStart = offset + 512;
		if (name === entryName) {
			return archive.toString("utf8", bodyStart, bodyStart + size);
		}
		offset = bodyStart + Math.ceil(size / 512) * 512;
	}
	throw new Error(`Missing TAR entry: ${entryName}`);
}

describe("BackupService", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("exports and restores metadata and nested images in a TAR dump", async () => {
		const fixtureDirectory = await fs.mkdtemp(
			path.join(os.tmpdir(), "backup-tar-test-"),
		);
		const importNdjson = vi.spyOn(BackupService, "importSourceNdjson");
		try {
			const imagePath = path.join(fixtureDirectory, "image.jpg");
			await fs.writeFile(imagePath, "image bytes");
			const imageStats = await fs.stat(imagePath);
			const filePath = "folder/image.jpg";
			mockFindSource.mockResolvedValue({ id: "source-1" });
			mockFindMany.mockResolvedValueOnce([
				{
					id: "media-1",
					filePath,
					fileName: "image.jpg",
					description: "a long prompt with a newline\n".repeat(4000),
				},
			]);
			mockGetStream.mockResolvedValue({
				stream: Readable.from(["image bytes"]),
				stats: imageStats,
			});

			const dump = await BackupService.createDump("source-1", "tar", {
				includeImages: true,
			});
			if (!(dump instanceof ReadableStream)) {
				throw new Error("Expected TAR stream");
			}
			const archive = Buffer.from(await new Response(dump).arrayBuffer());
			const metadata = readTarEntry(archive, "dump.ndjson");
			const image = readTarEntry(archive, `images/${filePath}`);

			expect(JSON.parse(metadata.trim())).toMatchObject({
				filePath,
				fileName: "image.jpg",
			});
			expect(image).toBe("image bytes");
			expect(mockGetStream).toHaveBeenCalledWith(filePath);

			importNdjson.mockImplementationOnce(async (_sourceId, ndjsonPath) => {
				expect(await fs.readFile(ndjsonPath, "utf8")).toBe(metadata);
				return { importedCount: 1, skippedCount: 0, errors: [] };
			});
			const archivePath = path.join(fixtureDirectory, "backup.tar");
			await fs.writeFile(archivePath, archive);
			await expect(
				BackupService.importSourceTar("source-1", archivePath),
			).resolves.toMatchObject({ success: true, importedCount: 1 });
			expect(mockPut).toHaveBeenCalledExactlyOnceWith(
				path.join("folder", "image.jpg"),
				Buffer.from("image bytes"),
			);
		} finally {
			importNdjson.mockRestore();
			await fs.rm(fixtureDirectory, { recursive: true, force: true });
		}
	});

	it("rejects symbolic-link entries before restoring media", async () => {
		const fixtureDirectory = await fs.mkdtemp(
			path.join(os.tmpdir(), "backup-tar-test-"),
		);
		try {
			const archivePath = path.join(fixtureDirectory, "backup.tar");
			const archive = pack();
			const output = pipeline(archive, createWriteStream(archivePath));
			archive.entry({ name: "dump.ndjson" }, "");
			archive.entry({ name: "images/image.jpg" }, "image bytes");
			archive.entry({
				name: "images/alias.jpg",
				type: "symlink",
				linkname: "image.jpg",
			});
			archive.finalize();
			await output;
			mockFindSource.mockResolvedValue({ id: "source-1" });

			await expect(
				BackupService.importSourceTar("source-1", archivePath),
			).rejects.toThrow("Unsupported TAR entry type: symlink");
			expect(mockPut).not.toHaveBeenCalled();
		} finally {
			await fs.rm(fixtureDirectory, { recursive: true, force: true });
		}
	});

	describe("_transformMediaList", () => {
		it("should include source and confidence in the exported dump", () => {
			const mockMediaList = [
				{
					id: "media-1",
					filePath: "path/to/media.jpg",
					fileName: "media.jpg",
					// ... other fields
					tags: [
						{
							tag: { name: "tag1" },
							tagType: "positive",
							confidence: 0.95,
							source: "AI",
						},
						{
							tag: { name: "tag2" },
							tagType: "negative",
							confidence: null,
							source: "manual",
						},
					],
					characters: [
						{
							character: {
								name: "char1",
								description: "desc",
								ips: [{ name: "ip1" }],
							},
							confidence: 0.8,
							source: "AI",
						},
					],
					ips: [
						{
							ip: { name: "ip1", description: "desc" },
							confidence: 0.7,
							source: "AI",
						},
					],
					authors: [],
					projects: [],
					urls: [],
					generationInfo: null,
				},
			];

			const result = BackupService._transformMediaList(mockMediaList);

			expect(result).toHaveLength(1);
			const item = result[0];

			// Verify Tags
			expect(item.tags).toHaveLength(2);
			expect(item.tags?.[0]).toMatchObject({
				name: "tag1",
				type: "positive",
				confidence: 0.95,
				source: "AI",
			});
			expect(item.tags?.[1]).toMatchObject({
				name: "tag2",
				type: "negative",
				confidence: null,
				source: "manual",
			});

			// Verify Characters
			expect(item.characters).toHaveLength(1);
			expect(item.characters?.[0]).toMatchObject({
				name: "char1",
				confidence: 0.8,
				source: "AI",
			});
			expect(item.characters?.[0].linkedIps).toContain("ip1");

			// Verify IPs
			expect(item.ips).toHaveLength(1);
			expect(item.ips?.[0]).toMatchObject({
				name: "ip1",
				confidence: 0.7,
				source: "AI",
			});
		});
	});

	describe("_restoreRelations", () => {
		it("pipelines Bun.SQL relation inserts once tag COPY completes", async () => {
			class InsertQuery extends QueryPromise<void> {
				constructor(readonly execute: () => Promise<void>) {
					super();
				}
			}

			const nativeTx = {} as TransactionSQL;
			const copy = Promise.withResolvers<void>();
			const project = Promise.withResolvers<void>();
			const projectQuery = new InsertQuery(vi.fn(() => project.promise));
			const characterQuery = new InsertQuery(vi.fn(() => Promise.resolve()));
			vi.mocked(copyBackupMediaTags).mockReturnValueOnce(copy.promise);
			mockValues
				.mockReturnValueOnce({
					onConflictDoNothing: vi.fn(() => projectQuery),
					onConflictDoUpdate: vi.fn(),
				})
				.mockReturnValueOnce({
					onConflictDoNothing: vi.fn(() => characterQuery),
					onConflictDoUpdate: vi.fn(),
				});

			const restore = BackupService._restoreRelations(
				{
					validItems: [
						{
							filePath: "media.jpg",
							tags: [{ name: "tag" }],
							projects: [{ name: "project" }],
							characters: [{ name: "character" }],
						},
					],
					mediaPathToId: new Map([["media.jpg", "media-id"]]),
					tagMap: new Map([["tag", "tag-id"]]),
					authorMap: new Map(),
					projectMap: new Map([["project", "project-id"]]),
					ipMap: new Map(),
					charMap: new Map([["character", "character-id"]]),
				},
				db,
				nativeTx,
			);

			try {
				await vi.waitFor(() =>
					expect(copyBackupMediaTags).toHaveBeenCalledOnce(),
				);
				expect(db.insert).not.toHaveBeenCalled();
				copy.resolve();
				await vi.waitFor(() => {
					expect(projectQuery.execute).toHaveBeenCalledOnce();
					expect(characterQuery.execute).toHaveBeenCalledOnce();
				});
				expect(db.insert).toHaveBeenCalledTimes(2);
				expect(db.insert).toHaveBeenNthCalledWith(1, mediaProjects);
				expect(db.insert).toHaveBeenNthCalledWith(2, mediaCharacters);
			} finally {
				copy.resolve();
				project.resolve();
				await restore;
			}
		});

		it("should restore source and confidence for relations", async () => {
			const validItems: MediaDumpItem[] = [
				{
					filePath: "media1.jpg",
					tags: [
						{ name: "tag1", type: "positive", confidence: 0.9, source: "AI" },
						{ name: "tag2", type: "positive", source: "manual" }, // no confidence
						{ name: "tag3", type: "positive" }, // no source, no confidence (should default)
					],
					characters: [
						{ name: "char1", confidence: 0.85, source: "AI" },
						{ name: "char2" }, // defaults
					],
					ips: [
						{ name: "ip1", confidence: 0.75, source: "AI" },
						{ name: "ip2" }, // defaults
					],
				},
			];

			const mediaPathToId = new Map([["media1.jpg", "media-uuid"]]);
			const tagMap = new Map([
				["tag1", "tag-1-uuid"],
				["tag2", "tag-2-uuid"],
				["tag3", "tag-3-uuid"],
			]);
			const charMap = new Map([
				["char1", "char-1-uuid"],
				["char2", "char-2-uuid"],
			]);
			const ipMap = new Map([
				["ip1", "ip-1-uuid"],
				["ip2", "ip-2-uuid"],
			]);

			await BackupService._restoreRelations({
				validItems,
				mediaPathToId,
				tagMap,
				authorMap: new Map(),
				projectMap: new Map(),
				ipMap,
				charMap,
			});

			// Helper to extract values for a specific table in a robust way
			const getValuesForTable = (tableSchema: any) => {
				const values: any[] = [];
				(db.insert as any).mock.calls.forEach(
					(insertArgs: any[], index: number) => {
						if (insertArgs[0] === tableSchema) {
							const valuesCall = mockValues.mock.calls[index] as any[];
							if (valuesCall?.[0]) {
								values.push(...(valuesCall[0] as any[]));
							}
						}
					},
				);
				return values;
			};

			const tagsData = getValuesForTable(mediaTags);
			const charsData = getValuesForTable(mediaCharacters);
			const ipsData = getValuesForTable(mediaIps);

			const expectedTagsCount = 3;
			const expectedCharsCount = 2;
			const expectedIpsCount = 2;

			// Assert Tags
			expect(tagsData).toHaveLength(expectedTagsCount);
			expect(tagsData).toContainEqual(
				expect.objectContaining({
					tagId: "tag-1-uuid",
					confidence: 0.9,
					source: "AI",
				}),
			);
			expect(tagsData).toContainEqual(
				expect.objectContaining({
					tagId: "tag-2-uuid",
					confidence: null,
					source: "manual",
				}),
			);
			expect(tagsData).toContainEqual(
				expect.objectContaining({
					tagId: "tag-3-uuid",
					confidence: null,
					source: "restored", // Default
				}),
			);

			// Assert Characters
			expect(charsData).toHaveLength(expectedCharsCount);
			expect(charsData).toContainEqual(
				expect.objectContaining({
					characterId: "char-1-uuid",
					confidence: 0.85,
					source: "AI",
				}),
			);
			expect(charsData).toContainEqual(
				expect.objectContaining({
					characterId: "char-2-uuid",
					confidence: null,
					source: "restored", // Default
				}),
			);

			// Assert IPs
			expect(ipsData).toHaveLength(expectedIpsCount);
			expect(ipsData).toContainEqual(
				expect.objectContaining({
					ipId: "ip-1-uuid",
					confidence: 0.75,
					source: "AI",
				}),
			);
			expect(ipsData).toContainEqual(
				expect.objectContaining({
					ipId: "ip-2-uuid",
					confidence: null,
					source: "restored", // Default
				}),
			);
		});
	});
});
