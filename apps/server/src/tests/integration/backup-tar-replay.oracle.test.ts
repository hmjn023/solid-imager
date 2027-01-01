import { createRepositories } from "@solid-imager/db";
import { activeRuns as jobs } from "@solid-imager/db";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import {
	mkdir,
	stat,
	mkdtemp,
	readFile,
	readdir,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { MediaType } from "@solid-imager/core/media";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, inArray } from "drizzle-orm";
import * as fc from "fast-check";
import { pack } from "tar-stream";
import { vi, expect, it } from "vitest";
import { LocalDriver } from "@solid-imager/backend/storage/local";
import { db } from "@solid-imager/backend/db";
import { mediaSources, medias, mediaTags, tags } from "@solid-imager/db/schema";
import { BackupService } from "@solid-imager/backend/services/backup-service";

type Tag = {
	name: "archived" | "old" | "unrelated";
	type: "positive" | "negative";
	confidence: number | null;
	source: string;
};

type MediaInput = {
	mediaType: MediaType;
	bytes: number[];
	description: string | null;
	tagType: Tag["type"];
	confidence: Tag["confidence"];
};

type History = {
	fileName: string;
	overlap: boolean;
	media: [MediaInput, MediaInput];
};

type Entry = {
	mediaType: MediaType;
	description: string | null;
	fileSize: number;
	indexedAt: number;
	tags: Tag[];
};

const archivedTime = Date.UTC(2025, 0, 2);
const earlierTime = Date.UTC(2025, 0, 1);
const unrelatedPath = "existing/unrelated.bin";
const unrelatedBytes = [12, 0, 235];
const unrelatedTag: Tag = {
	name: "unrelated",
	type: "positive",
	confidence: null,
	source: "manual",
};
const unrelatedEntry: Entry = {
	mediaType: "video",
	description: "Keep existing entry",
	fileSize: unrelatedBytes.length,
	indexedAt: earlierTime,
	tags: [unrelatedTag],
};

function paths(fileName: string): [string, string] {
	return [`nested/first/${fileName}`, `nested/second/${fileName}`];
}

function expectedRestore(history: History) {
	const entries: Record<string, Entry> = { [unrelatedPath]: unrelatedEntry };
	const bytes: Record<string, number[]> = { [unrelatedPath]: unrelatedBytes };
	for (const [index, relative] of paths(history.fileName).entries()) {
		const { mediaType, description, tagType, confidence } =
			history.media[index];
		bytes[relative] = history.media[index].bytes;
		entries[relative] = {
			mediaType,
			description,
			fileSize: bytes[relative].length,
			indexedAt: history.overlap && index === 0 ? earlierTime : archivedTime,
			tags: [
				{
					name: "archived",
					type: tagType,
					confidence,
					source: "oracle-fixture",
				},
			],
		};
	}
	return {
		result: {
			success: true,
			importedCount: history.media.length,
			skippedCount: 0,
			errors: [],
		},
		bytes,
		entries,
		retainsDestinationIds: true,
		usesDestinationRowIds: true,
	};
}

async function writeEntryFile(
	directory: string,
	relative: string,
	bytes: number[],
) {
	const file = path.join(directory, relative);
	await mkdir(path.dirname(file), { recursive: true });
	await writeFile(file, Buffer.from(bytes));
}

function archiveFixture(history: History, root: string) {
	const origin = { id: randomUUID(), directory: path.join(root, "origin") };
	const target = { id: randomUUID(), directory: path.join(root, "target") };
	const tagIds = {
		archived: randomUUID(),
		old: randomUUID(),
		unrelated: randomUUID(),
	};
	return {
		origin,
		target,
		path: path.join(root, "backup.tar"),
		async seed() {
			await db.insert(mediaSources).values(
				[origin, target].map(({ id, directory }) => ({
					id,
					name: id,
					type: "local" as const,
					connectionInfo: { path: directory },
				})),
			);
			await db.insert(tags).values(
				Object.entries(tagIds).map(([name, id]) => ({
					id,
					name: `oracle-${name}-${id}`,
				})),
			);
			const add = async (
				source: typeof origin,
				relative: string,
				bytes: number[],
				entry: Entry,
			) => {
				await writeEntryFile(source.directory, relative, bytes);
				const [row] = await db
					.insert(medias)
					.values({
						mediaSourceId: source.id,
						filePath: relative,
						fileName: path.basename(relative),
						mediaType: entry.mediaType,
						description: entry.description,
						width: 10,
						height: 10,
						fileSize: entry.fileSize,
						indexedAt: new Date(entry.indexedAt),
					})
					.returning({ id: medias.id });
				await db.insert(mediaTags).values(
					entry.tags.map((tag) => ({
						mediaId: row.id,
						tagId: tagIds[tag.name],
						tagType: tag.type,
						confidence: tag.confidence,
						source: tag.source,
					})),
				);
				return row.id;
			};
			const originIds = new Set<string>();
			for (const [index, relative] of paths(history.fileName).entries()) {
				const sample = history.media[index];
				const id = await add(origin, relative, sample.bytes, {
					mediaType: sample.mediaType,
					description: sample.description,
					fileSize: sample.bytes.length,
					indexedAt: archivedTime,
					tags: [
						{
							name: "archived",
							type: sample.tagType,
							confidence: sample.confidence,
							source: "oracle-fixture",
						},
					],
				});
				originIds.add(id);
			}
			const unrelatedId = await add(
				target,
				unrelatedPath,
				unrelatedBytes,
				unrelatedEntry,
			);
			const initialTargetIds = new Map([[unrelatedPath, unrelatedId]]);
			if (history.overlap) {
				const [relative] = paths(history.fileName);
				const old = await add(target, relative, [228], {
					mediaType: "image",
					description: "Old description",
					fileSize: 1,
					indexedAt: earlierTime,
					tags: [
						{
							name: "old",
							type: "negative",
							confidence: null,
							source: "manual",
						},
					],
				});
				initialTargetIds.set(relative, old);
			}
			return { originIds, initialTargetIds };
		},
		async read() {
			const names = new Map<string, string>(
				Object.entries(tagIds).map(([name, id]) => [id, name]),
			);
			const rows = await db.query.medias.findMany({
				where: { mediaSourceId: target.id },
				with: { tags: true },
				orderBy: { filePath: "asc" },
			});
			return {
				ids: new Map(rows.map((row) => [row.filePath, row.id])),
				entries: Object.fromEntries(
					rows.map((row) => [
						row.filePath,
						{
							mediaType: row.mediaType,
							description: row.description,
							fileSize: row.fileSize,
							indexedAt: row.indexedAt.getTime(),
							tags: row.tags
								.map((tag) => ({
									name: names.get(tag.tagId),
									type: tag.tagType,
									confidence: tag.confidence,
									source: tag.source,
								}))
								.sort(
									(left, right) =>
										(left.name ?? "").localeCompare(right.name ?? "") ||
										left.type.localeCompare(right.type),
								),
						},
					]),
				),
			};
		},
		async cleanup() {
			await db
				.delete(mediaSources)
				.where(inArray(mediaSources.id, [origin.id, target.id]));
			await db.delete(tags).where(inArray(tags.id, Object.values(tagIds)));
		},
	};
}

async function allFileBytes(directory: string) {
	const entries = await readdir(directory, {
		recursive: true,
		withFileTypes: true,
	});
	const files = entries
		.filter((entry) => entry.isFile())
		.map((entry) => path.join(entry.parentPath, entry.name))
		.sort();
	return Object.fromEntries(
		await Promise.all(
			files.map(async (file) => [
				path.relative(directory, file),
				Array.from(await readFile(file)),
			]),
		),
	);
}

const media: fc.Arbitrary<MediaInput> = fc.record({
	mediaType: fc.constantFrom<MediaType>("image", "video", "audio"),
	bytes: fc.array(fc.integer({ min: 0, max: 255 }), {
		minLength: 3,
		maxLength: 12,
	}),
	description: fc.option(fc.string({ minLength: 1, maxLength: 15 }), {
		nil: null,
	}),
	tagType: fc.constantFrom<Tag["type"]>("positive", "negative"),
	confidence: fc.constantFrom(null, 0, 0.5, 1),
});
const exampleImage: MediaInput = {
	mediaType: "image",
	bytes: [0, 1, 255],
	description: "Image",
	tagType: "positive",
	confidence: 1,
};
const exampleAudio: MediaInput = {
	mediaType: "audio",
	bytes: [255, 17, 0],
	description: null,
	tagType: "negative",
	confidence: 0,
};
const audioHistory = "preserve audio and distinct paths that share a basename";
const overlapHistory = "replace stale data and keep destination ids on replay";
const lawId = "tar-backup-replay";

oracleProperty({
	id: lawId,
	law: {
		statement:
			"Restoring a local TAR dump copies original bytes and stored media metadata by relative path. Repeating the same restore keeps identifiers and replaces stale tags on matched media without affecting unrelated entries.",
		authority:
			"The media dump schema, source-and-path upsert and relation replacement in BackupService, and the existing TAR round-trip integration test.",
		limits:
			"Local sources, two distinct paths in a small valid archive, and tag relationships. Uses PGlite and real temporary files. Other associations, and remote storage are outside this law.",
	},
	owns: [
		"packages/backend/src/services/backup-service.ts#_restoreMediaRecords",
	],
	histories: {
		arbitrary: fc.record({
			fileName: fc.constantFrom("shared.bin", "same file.bin"),
			overlap: fc.boolean(),
			media: fc.tuple(media, media),
		}),
		runs: 8,
		fixedSeeds: [27279],
		fixed: [
			{
				name: audioHistory,
				history: {
					fileName: "shared.bin",
					overlap: false,
					media: [exampleImage, exampleAudio],
				},
			},
			{
				name: overlapHistory,
				history: {
					fileName: "same file.bin",
					overlap: true,
					media: [
						exampleAudio,
						{
							...exampleImage,
							bytes: [3, 4, 5],
							tagType: "negative",
							confidence: null,
						},
					],
				},
			},
		],
	},
	model: expectedRestore,
	async driver(history, observe) {
		const root = await mkdtemp(
			path.join(tmpdir(), "solid-imager-backup-oracle-"),
		);
		const fixture = archiveFixture(history, root);
		try {
			const { originIds, initialTargetIds } = await fixture.seed();
			const archive = await BackupService.createDump(fixture.origin.id, "tar", {
				includeImages: true,
			});
			await pipeline(archive, createWriteStream(fixture.path));
			// Interrupt after one real write, before the database import. File iteration order is immaterial.
			const initial = await fixture.read();
			const put = LocalDriver.prototype.put;
			let writes = 0;
			const failure = vi
				.spyOn(LocalDriver.prototype, "put")
				.mockImplementation(async function (
					this: LocalDriver,
					relative,
					content,
				) {
					if (++writes === 2) throw new Error("interrupted original restore");
					return put.call(this, relative, content);
				});
			try {
				await expect(
					BackupService.importSourceTar(fixture.target.id, fixture.path),
				).rejects.toThrow("interrupted original restore");
				expect(await fixture.read()).toEqual(initial);
			} finally {
				failure.mockRestore();
			}
			let previousIds = initialTargetIds;
			for (const attempt of [1, 2]) {
				try {
					const { success, importedCount, skippedCount, errors } =
						await BackupService.importSourceTar(
							fixture.target.id,
							fixture.path,
						);
					const { ids, entries } = await fixture.read();
					observe(`restore ${attempt}`, {
						result: { success, importedCount, skippedCount, errors },
						bytes: await allFileBytes(fixture.target.directory),
						entries,
						retainsDestinationIds: [...previousIds].every(
							([relative, id]) => ids.get(relative) === id,
						),
						usesDestinationRowIds: [...ids.values()].every(
							(id) => !originIds.has(id),
						),
					});
					previousIds = ids;
				} catch (error) {
					observe(`restore ${attempt}`, { error: String(error) });
					break;
				}
			}
		} finally {
			try {
				await fixture.cleanup();
			} finally {
				await rm(root, { recursive: true, force: true });
			}
		}
	},
	check: (_history, trace, expected) =>
		differs("first restore", lawId, trace[0]?.value, expected) ??
		differs("replayed restore", lawId, trace[1]?.value, expected) ??
		pass,
	calibrations: [
		{
			name: "reject a destination identifier that changes on replay",
			law: lawId,
			history: { fixed: overlapHistory },
			corrupt: (trace) =>
				trace.map((entry) =>
					entry.checkpoint === "restore 2"
						? {
								...entry,
								value: {
									...(entry.value as ReturnType<typeof expectedRestore>),
									retainsDestinationIds: false,
								},
							}
						: entry,
				),
		},
	],
});

it("rejects missing originals at export and before writing a partial legacy archive", async () => {
	const root = await mkdtemp(path.join(tmpdir(), "si-incomplete-"));
	const history: History = {
		fileName: "shared.bin",
		overlap: true,
		media: [exampleImage, exampleAudio],
	};
	const fixture = archiveFixture(history, root);
	try {
		await fixture.seed();
		const [present, missing] = paths(history.fileName);
		const initial = await fixture.read();
		const originalFiles = await allFileBytes(fixture.target.directory);
		await rm(path.join(fixture.origin.directory, missing));
		const archive = await BackupService.createDump(fixture.origin.id, "tar", {
			includeImages: true,
		});
		await expect(
			pipeline(archive, createWriteStream(fixture.path)),
		).rejects.toThrow();

		const partial = pack();
		const output = pipeline(partial, createWriteStream(fixture.path));
		partial.entry(
			{ name: "dump.ndjson" },
			[present, missing]
				.map((filePath) =>
					JSON.stringify({ filePath, fileName: history.fileName }),
				)
				.join("\n"),
		);
		partial.entry(
			{ name: "images/" + present },
			Buffer.from(exampleImage.bytes),
		);
		partial.finalize();
		await output;
		const broken = path.join(root, "truncated.tar");
		await writeFile(broken, (await readFile(fixture.path)).subarray(0, 256));
		await expect(
			BackupService.importSourceTar(fixture.target.id, broken),
		).rejects.toThrow();
		await expect(
			BackupService.importSourceTar(fixture.target.id, fixture.path),
		).rejects.toThrow("Missing original");
		expect(await fixture.read()).toEqual(initial);
		expect(await allFileBytes(fixture.target.directory)).toEqual(originalFiles);
	} finally {
		try {
			await fixture.cleanup();
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	}
});

// On POSIX a literal backslash is part of the local filename.
it.each(path.sep === "/" ? ["shared.bin", "a\\b.jpg"] : ["shared.bin"])(
	"restores metadata only when the destination has all originals (%s)",
	async (fileName) => {
		const root = await mkdtemp(path.join(tmpdir(), "si-metadata-"));
		const history: History = {
			fileName,
			overlap: true,
			media: [exampleImage, exampleAudio],
		};
		const fixture = archiveFixture(history, root);
		try {
			await fixture.seed();
			const archive = await BackupService.createDump(fixture.origin.id, "tar", {
				includeImages: false,
			});
			await pipeline(archive, createWriteStream(fixture.path));
			await expect(
				BackupService.importSourceTar(fixture.target.id, fixture.path),
			).rejects.toThrow("Missing original");
			await writeEntryFile(
				fixture.target.directory,
				paths(history.fileName)[1],
				exampleAudio.bytes,
			);
			const files = await allFileBytes(fixture.target.directory);
			await expect(
				BackupService.importSourceTar(fixture.target.id, fixture.path),
			).resolves.toMatchObject({
				success: true,
				includesOriginals: false,
				importedCount: 2,
			});
			expect(await allFileBytes(fixture.target.directory)).toEqual(files);
		} finally {
			try {
				await fixture.cleanup();
			} finally {
				await rm(root, { recursive: true, force: true });
			}
		}
	},
);

it("refuses stale TAR publication and stale metadata after the restore is reclaimed", async () => {
	const root = await mkdtemp(path.join(tmpdir(), "si-reclaim-"));
	const fixture = archiveFixture(
		{
			fileName: "shared.bin",
			overlap: true,
			media: [exampleAudio, exampleImage],
		},
		root,
	);
	const repo = createRepositories(() => db, console).job;
	try {
		await fixture.seed();
		const archive = await BackupService.createDump(fixture.origin.id, "tar", {
			includeImages: true,
		});
		await pipeline(archive, createWriteStream(fixture.path));
		const dump = path.join(root, "dump.ndjson");
		await pipeline(
			await BackupService.createDump(fixture.origin.id, "ndjson"),
			createWriteStream(dump),
		);
		await repo.create({
			type: "source_restore",
			mediaSourceId: fixture.target.id,
			payload: { mode: "tar", inputPath: fixture.path },
		});
		const [old] = await repo.claimPending(1, {
			includeTypes: ["source_restore"],
			poolLimit: 1,
		});
		await db
			.update(jobs)
			.set({ leaseExpiresAt: new Date(0) })
			.where(eq(jobs.id, old.id));
		await repo.requeueStaleInProgress();
		const [current] = await repo.claimPending(1, {
			includeTypes: ["source_restore"],
			poolLimit: 1,
		});
		const before = await fixture.read();
		const bytes = await allFileBytes(fixture.target.directory);
		await expect(
			BackupService.importSourceTar(fixture.target.id, fixture.path, old),
		).rejects.toThrow("Job claim lost");
		await expect(
			BackupService.importSourceNdjson(fixture.target.id, dump, old),
		).rejects.toThrow("Job claim lost");
		expect(await allFileBytes(fixture.target.directory)).toEqual(bytes);
		expect(await fixture.read()).toEqual(before);
		expect(
			await BackupService.importSourceTar(
				fixture.target.id,
				fixture.path,
				current,
			),
		).toMatchObject({ success: true, importedCount: 2 });
	} finally {
		await db.delete(jobs).where(eq(jobs.mediaSourceId, fixture.target.id));
		await fixture.cleanup();
		await rm(root, { recursive: true, force: true });
	}
});

it.skipIf(process.platform === "win32")(
	"preserves private permissions across restore",
	async () => {
		const dir = await mkdtemp(path.join(tmpdir(), "restore-mode-"));
		try {
			const dest = path.join(dir, "private");
			await writeFile(dest, "old", { mode: 0o600 });
			await new LocalDriver({ path: dir }).put("private", Buffer.from("new"));
			expect((await stat(dest)).mode & 0o777).toBe(0o600);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	},
);
