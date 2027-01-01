import { constants } from "node:fs";
import {
	copyFile,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	unlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { IAuthorRepository } from "@solid-imager/core/authors";
import type { CharacterRepository } from "@solid-imager/core/characters";
import { UnreconciledStorageError } from "@solid-imager/core/errors";
import type { IIpRepository } from "@solid-imager/core/ips";
import type { RunServices } from "@solid-imager/core/jobs";
import type { Media } from "@solid-imager/core/media";
import type {
	IMediaStorage,
	Transaction,
	TransactionManager,
} from "@solid-imager/core/ports";
import type { IProjectRepository } from "@solid-imager/core/projects";
import type { SourceRepository } from "@solid-imager/core/sources";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import { createMediaDeletionEffects } from "../services/media-deletion-effects";
import {
	type MediaTransferRepository,
	MediaTransferService,
} from "../services/media-transfer-service";

const sourceId = "11111111-1111-4111-8111-111111111111";
const targetId = "22222222-2222-4222-8222-222222222222";
const mediaId = "33333333-3333-4333-8333-333333333333";
const copiedId = "44444444-4444-4444-8444-444444444444";
const existingId = "55555555-5555-4555-8555-555555555555";
const filename = "image.png";
const sourceBytes = "moving image";
const existingBytes = "existing image";
const timestamp = new Date("2026-01-01T00:00:00Z");

const faults = [
	"none",
	"copy",
	"insert",
	"metadata",
	"regions",
	"copy-rollback-cleanup",
	"source-row",
	"rollback-cleanup",
	"destination-lookup",
	"commit-rolled-back",
	"commit-committed",
	"source-cleanup",
	"thumbnail-cleanup",
] as const;
type Fault = (typeof faults)[number];
type History = { collision: boolean; attempts: Fault[] };
type Outcome = "moved" | "retryable" | "unreconciled" | "unexpected";
type Contents = Record<string, string>;
type Snapshot = {
	outcome: Outcome;
	source: Contents;
	destination: Contents;
	committed: Record<string, string>;
	cleanupRuns: number;
};

function media(
	id: string,
	mediaSourceId: string,
	filePath: string,
	data: string,
): Media {
	return {
		id,
		mediaSourceId,
		filePath,
		fileName: filePath,
		mediaType: "image",
		width: 1,
		height: 1,
		fileSize: data.length,
		description: null,
		createdAt: timestamp,
		modifiedAt: timestamp,
		indexedAt: timestamp,
		status: "active",
	};
}

// A failed attempt can be safely replayed only after rollback of both stores.
// Commit acknowledgement failure is ambiguous to the caller in either DB outcome.
const rolledBack = {
	outcome: "retryable",
	rowsMoved: false,
	copyPresent: false,
	sourceRemoved: false,
	cleanupRuns: 0,
} as const;
const unresolved = {
	...rolledBack,
	outcome: "unreconciled",
	copyPresent: true,
} as const;
const faultOutcomes = {
	copy: rolledBack,
	insert: rolledBack,
	metadata: rolledBack,
	regions: rolledBack,
	"copy-rollback-cleanup": unresolved,
	"source-row": rolledBack,
	"rollback-cleanup": unresolved,
	"destination-lookup": unresolved,
	"commit-rolled-back": unresolved,
	"commit-committed": { ...unresolved, rowsMoved: true },
	"source-cleanup": { ...unresolved, rowsMoved: true, cleanupRuns: 1 },
	"thumbnail-cleanup": {
		...unresolved,
		rowsMoved: true,
		sourceRemoved: true,
		cleanupRuns: 1,
	},
	none: {
		outcome: "moved",
		rowsMoved: true,
		copyPresent: true,
		sourceRemoved: true,
		cleanupRuns: 1,
	},
} as const;

function expectedSnapshots(history: History): Snapshot[] {
	const snapshots: Snapshot[] = [];
	const copiedName = history.collision ? "image-2.png" : filename;
	for (const fault of history.attempts) {
		const expected = faultOutcomes[fault];
		const destination: Contents = history.collision
			? { [filename]: existingBytes }
			: {};
		const committed: Snapshot["committed"] = history.collision
			? { [existingId]: `${targetId}/${filename}` }
			: {};
		if (expected.copyPresent) destination[copiedName] = sourceBytes;
		if (expected.rowsMoved) committed[copiedId] = `${targetId}/${copiedName}`;
		else committed[mediaId] = `${sourceId}/${filename}`;
		snapshots.push({
			outcome: expected.outcome,
			source: expected.sourceRemoved ? {} : { [filename]: sourceBytes },
			destination,
			committed,
			cleanupRuns: expected.cleanupRuns,
		});
		if (expected.outcome !== "retryable") break;
	}
	return snapshots;
}

async function readDirectory(directory: string): Promise<Contents> {
	const entries = await readdir(directory);
	return Object.fromEntries(
		await Promise.all(
			entries.map(async (name) => [
				name,
				await readFile(path.join(directory, name), "utf8"),
			]),
		),
	);
}

function fixture(sourcePath: string, targetPath: string, collision: boolean) {
	const failure = new Error("Injected transfer failure");
	let fault: Fault = "none";
	let cleanupRuns = 0;
	let committed = new Map([
		[mediaId, media(mediaId, sourceId, filename, sourceBytes)],
	]);
	if (collision)
		committed.set(
			existingId,
			media(existingId, targetId, filename, existingBytes),
		);
	const handle = {};
	let pending: Map<string, Media> | undefined;
	function transactionRows(tx: Transaction) {
		if (tx !== handle || !pending)
			throw new Error("Expected an active transaction");
		return pending;
	}
	const transactionManager: TransactionManager = {
		async transaction(callback) {
			pending = new Map(committed);
			try {
				const result = await callback(handle);
				if (fault === "commit-rolled-back") throw failure;
				committed = pending;
				if (fault === "commit-committed") throw failure;
				return result;
			} finally {
				pending = undefined;
			}
		},
	};
	const repository: MediaTransferRepository = {
		findById: async (id, tx) => transactionRows(tx).get(id) ?? null,
		async create(input, tx) {
			if (fault === "insert" || fault === "copy-rollback-cleanup")
				throw failure;
			const entry = {
				...media(copiedId, input.mediaSourceId, input.filePath, sourceBytes),
				fileName: input.fileName,
			};
			transactionRows(tx).set(entry.id, entry);
			return entry;
		},
		async delete(id, tx) {
			if (fault === "source-row" || fault === "rollback-cleanup") throw failure;
			transactionRows(tx).delete(id);
		},
		async getAuthors(_, tx) {
			transactionRows(tx);
			if (fault === "metadata") throw failure;
			return [];
		},
		getUrls: async () => [],
		addUrls: async () => [],
		update: async () => {
			throw new Error("Unexpected media update");
		},
	};
	const sources: Pick<SourceRepository, "findById"> = {
		async findById(id, tx) {
			const rows = transactionRows(tx);
			if (
				fault === "destination-lookup" &&
				id === targetId &&
				rows.has(copiedId)
			)
				throw failure;
			const directory =
				id === sourceId ? sourcePath : id === targetId ? targetPath : undefined;
			return directory
				? {
						id,
						name: id,
						type: "local",
						description: null,
						connectionInfo: { path: directory },
						createdAt: timestamp,
						updatedAt: timestamp,
					}
				: null;
		},
	};
	const storage: Pick<IMediaStorage, "copyFile" | "deleteFile"> = {
		async copyFile(from, to, options) {
			if (fault === "copy") throw failure;
			const requested = options.filename ?? path.basename(from);
			const { name, ext } = path.parse(requested);
			let filePath = requested;
			for (let suffix = 2; ; suffix++) {
				try {
					await copyFile(
						from,
						path.join(to, filePath),
						constants.COPYFILE_EXCL,
					);
					break;
				} catch (error) {
					if (
						!options.autoIncrement ||
						!(error instanceof Error) ||
						!("code" in error) ||
						error.code !== "EEXIST"
					)
						throw error;
					filePath = `${name}-${suffix}${ext}`;
				}
			}
			return {
				filePath,
				fileName: filePath,
				width: 1,
				height: 1,
				size: sourceBytes.length,
				createdAt: timestamp,
				modifiedAt: timestamp,
			};
		},
		async deleteFile(base, relative) {
			if (
				(base === targetPath &&
					(fault === "rollback-cleanup" ||
						fault === "copy-rollback-cleanup")) ||
				(base === sourcePath && fault === "source-cleanup")
			)
				throw failure;
			await unlink(path.join(base, relative));
		},
	};
	const logger = { info() {}, error() {}, warn() {} };
	const events = { publishSource() {}, notifyMediaCopied() {} };
	const deletion = createMediaDeletionEffects({
		storage,
		events,
		logger,
		thumbnails: {
			async deleteThumbnail() {
				if (fault === "thumbnail-cleanup") throw failure;
			},
		},
	});
	const projects: Pick<IProjectRepository, "findByMediaId"> = {
		findByMediaId: async () => [],
	};
	const characters: Pick<CharacterRepository, "getMediaCharacters"> = {
		getMediaCharacters: async () => [],
	};
	const ips: Pick<IIpRepository, "getMediaIps"> = {
		getMediaIps: async () => [],
	};
	const transfer = new MediaTransferService(
		repository,
		sources as SourceRepository,
		storage as IMediaStorage,
		{} as IAuthorRepository,
		projects as IProjectRepository,
		characters as CharacterRepository,
		ips as IIpRepository,
		transactionManager,
		{} as RunServices,
		events,
		deletion,
		logger,
		{
			async execute(actions) {
				if (actions.mediaDeletion) {
					if (committed.has(mediaId) || !committed.has(copiedId))
						throw new Error("Source cleanup ran before commit");
					cleanupRuns++;
					await deletion.execute(actions.mediaDeletion);
				}
			},
		},
		{ async addContextMetadataToExistingMedia() {} },
		async () => {
			if (fault === "regions") throw failure;
		},
		async () => {},
	);
	return async (injectedFault: Fault): Promise<Snapshot> => {
		fault = injectedFault;
		let outcome: Outcome;
		try {
			const result = await transfer.moveMedia(mediaId, targetId);
			const row = committed.get(copiedId);
			outcome =
				result.success &&
				row?.id === result.media.id &&
				row?.filePath === result.media.filePath
					? "moved"
					: "unexpected";
		} catch (error) {
			outcome =
				error instanceof UnreconciledStorageError
					? "unreconciled"
					: error === failure
						? "retryable"
						: "unexpected";
		}
		return {
			outcome,
			source: await readDirectory(sourcePath),
			destination: await readDirectory(targetPath),
			committed: Object.fromEntries(
				Array.from(committed.values(), (row) => [
					row.id,
					`${row.mediaSourceId}/${row.filePath}`,
				]),
			),
			cleanupRuns,
		};
	};
}

const lawId = "local-media-move-recovery";
const retryAfterRollback =
	"rollback twice and retry with an existing destination file";
const lostAcknowledgement =
	"preserve both files after a committed but unacknowledged move";

oracleProperty({
	id: lawId,
	law: {
		statement:
			"A safe retry follows a rollback that preserves the source and leaves no duplicate. A move keeps its committed destination, and incomplete cleanup or an uncertain commit requires reconciliation.",
		authority:
			"MediaDeletionPlan's post-commit cleanup contract, UnreconciledStorageError's retry contract, and existing media-transfer and bulk-operation recovery tests.",
		limits:
			"One local source item and an optional pre-existing destination filename. Observes real files and transaction-bound repository rows. Covers standalone move; excludes bulk orchestration, concurrent moves, and remote storage.",
	},
	owns: [
		"src/services/media-transfer-service.ts#MediaTransferService.moveMedia",
		"src/services/media-deletion-effects.ts#createMediaDeletionEffects",
	],
	histories: {
		arbitrary: fc.record({
			collision: fc.boolean(),
			attempts: fc.array(fc.constantFrom(...faults), {
				minLength: 1,
				maxLength: 4,
			}),
		}),
		runs: 40,
		fixedSeeds: [1523],
		fixed: [
			{
				name: retryAfterRollback,
				history: {
					collision: true,
					attempts: ["metadata", "source-row", "none"],
				},
			},
			{
				name: "roll back region transfer before deleting the source and retry",
				history: { collision: false, attempts: ["regions", "none"] },
			},
			{
				name: lostAcknowledgement,
				history: { collision: true, attempts: ["commit-committed", "none"] },
			},
			{
				name: "quarantine a possibly rolled back commit",
				history: { collision: false, attempts: ["commit-rolled-back", "none"] },
			},
			{
				name: "quarantine incomplete rollback cleanup",
				history: { collision: false, attempts: ["rollback-cleanup", "none"] },
			},
			{
				name: "quarantine an unavailable destination after copy",
				history: { collision: true, attempts: ["destination-lookup", "none"] },
			},
			{
				name: "keep the committed destination if removing the source fails",
				history: { collision: false, attempts: ["source-cleanup", "none"] },
			},
			{
				name: "keep the committed destination if removing a thumbnail fails",
				history: { collision: false, attempts: ["thumbnail-cleanup", "none"] },
			},
		],
	},
	model: expectedSnapshots,
	async driver(history, observe) {
		const directory = await mkdtemp(
			path.join(tmpdir(), "solid-imager-move-oracle-"),
		);
		try {
			const sourcePath = path.join(directory, "source");
			const targetPath = path.join(directory, "target");
			await Promise.all([mkdir(sourcePath), mkdir(targetPath)]);
			await writeFile(path.join(sourcePath, filename), sourceBytes);
			if (history.collision)
				await writeFile(path.join(targetPath, filename), existingBytes);
			const attempt = fixture(sourcePath, targetPath, history.collision);
			for (const [index, fault] of history.attempts.entries()) {
				const snapshot = await attempt(fault);
				observe(`attempt ${index + 1}`, snapshot);
				if (snapshot.outcome !== "retryable") break;
			}
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	},
	check: (_history, trace, expected) =>
		differs(
			"move attempts",
			lawId,
			trace,
			expected.map((value, index) => ({
				checkpoint: `attempt ${index + 1}`,
				value,
			})),
		) ?? pass,
	calibrations: [
		{
			name: "reject losing a committed copy after its acknowledgement is lost",
			law: lawId,
			history: { fixed: lostAcknowledgement },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: {
						...(entry.value as Snapshot),
						destination: { [filename]: existingBytes },
					},
				})),
		},
		{
			name: "reject a duplicate destination file after retry",
			law: lawId,
			history: { fixed: retryAfterRollback },
			corrupt: (trace) =>
				trace.map((entry) => {
					const snapshot = entry.value as Snapshot;
					return entry.checkpoint === "attempt 3"
						? {
								...entry,
								value: {
									...snapshot,
									destination: {
										...snapshot.destination,
										"image-3.png": sourceBytes,
									},
								},
							}
						: entry;
				}),
		},
	],
});
