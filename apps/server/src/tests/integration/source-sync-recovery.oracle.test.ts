import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultAppConfig } from "@solid-imager/core/config";
import { activeRuns, recordSourceChange } from "@solid-imager/db";
import {
	medias,
	mediaSources,
	sourceChanges,
	sourceSyncRuns,
	mediaProcessingStates,
} from "@solid-imager/db/schema";
import { oracleProperty, differs, pass } from "@tanstack/oracles";
import { eq } from "drizzle-orm";
import * as fc from "fast-check";
import { expect, it, vi } from "vitest";
import { MediaProcessingRepository as states } from "@solid-imager/backend/db/repositories";
import {
	acknowledgeSourceChange,
	beginScan,
	applySourceChange,
} from "@solid-imager/backend/services/source-sync-lease";
import { db } from "@solid-imager/backend/db";
import {
	mediaTask,
	requestMediaProcessing,
} from "@solid-imager/backend/jobs/media-tasks";
import { refreshChangedMedia } from "@solid-imager/backend/services/refresh-changed-media";
import { DirectorySyncService } from "@solid-imager/backend/services/directory-sync-service";

let rejectProcessing = false;
const config = structuredClone(defaultAppConfig);
config.jobs.enableAutoEmbeddingExtraction = false;
config.jobs.enableAutoCcipExtraction = true;
config.jobs.enableAutoTagging = true;
vi.mock("@solid-imager/backend/service-registry", () => ({
	services: {
		getConfigService: () => ({ getConfig: () => config }),
		getJobRepository: () => ({
			requestMediaProcessing: async (
				...args: Parameters<typeof requestMediaProcessing>
			) => {
				if (rejectProcessing) throw new Error("Queue unavailable");
				await requestMediaProcessing(...args);
			},
		}),
	},
}));
vi.mock("@solid-imager/backend/storage/server-media-storage", () => ({
	ServerMediaStorage: {
		getFileMetadata: async () => ({
			width: 20,
			height: 20,
			size: 10,
			modifiedAt: new Date(1000),
		}),
	},
}));

const law = "source-sync-recover-existing";
oracleProperty({
	id: law,
	law: {
		statement:
			"An existing file with a recorded change is refreshed before acknowledgement, and a failed enqueue leaves the path recoverable.",
		authority: "#966",
		limits:
			"One existing path, real PGlite and directory scan with a stubbed metadata reader.",
	},
	owns: [
		"packages/backend/src/services/directory-sync-service.ts",
		"packages/backend/src/services/refresh-changed-media.ts",
	],
	histories: {
		arbitrary: fc.array(fc.constantFrom("upsert", "delete", "fail", "scan"), {
			minLength: 1,
			maxLength: 5,
		}),
		runs: 4,
		fixedSeeds: [966],
		fixed: [
			{ name: "interrupted change", history: ["upsert", "fail", "scan"] },
			{ name: "offline recreation", history: ["delete", "scan"] },
			{ name: "clean restart", history: ["scan"] },
		],
	},
	model: (actions) => {
		let dirty = false,
			refreshed = false;
		return actions.map((action) => {
			if (action === "upsert" || action === "delete") dirty = true;
			if (action === "scan" && dirty) {
				refreshed = true;
				dirty = false;
			}
			return { dirty, width: refreshed ? 20 : 10, scheduled: refreshed };
		});
	},
	driver: async (actions, observe) => {
		const dir = await mkdtemp(join(tmpdir(), "sync-replay-"));
		const sourceId = crypto.randomUUID(),
			mediaId = crypto.randomUUID(),
			filePath = "one.png";
		try {
			await writeFile(join(dir, filePath), "image");
			await db.insert(mediaSources).values({
				id: sourceId,
				name: sourceId,
				type: "local",
				connectionInfo: { path: dir },
			});
			await db.insert(medias).values({
				id: mediaId,
				mediaSourceId: sourceId,
				filePath,
				fileName: filePath,
				mediaType: "image",
				width: 10,
				height: 10,
				modifiedAt: new Date(0),
			});
			for (const action of actions) {
				if (action === "upsert" || action === "delete")
					await recordSourceChange(db, sourceId, filePath, action);
				else {
					rejectProcessing = action === "fail";
					await DirectorySyncService.syncMediaSource(sourceId);
				}
				const changes = await db
					.select()
					.from(sourceChanges)
					.where(eq(sourceChanges.sourceId, sourceId));
				const [image] = await db
					.select()
					.from(medias)
					.where(eq(medias.id, mediaId));
				const tasks = await db
					.select()
					.from(mediaProcessingStates)
					.where(eq(mediaProcessingStates.mediaId, mediaId));
				observe(action, {
					dirty: changes.length > 0,
					width: image.width,
					scheduled: ["thumbnail", "metadata"].every((kind) =>
						tasks.some((row) => row.taskKind === kind),
					),
				});
			}
		} finally {
			rejectProcessing = false;
			await db.delete(mediaSources).where(eq(mediaSources.id, sourceId));
			await rm(dir, { recursive: true, force: true });
		}
	},
	check: (actions, trace, expected) =>
		differs(
			actions.join(","),
			law,
			trace.map((t) => t.value),
			expected,
		) ?? pass,
	calibrations: [
		{
			name: "lost change",
			law,
			history: { fixed: "interrupted change" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: { dirty: false, width: 10, scheduled: false },
				})),
		},
	],
});

it("fences stale callbacks before and after scan acknowledgement and refreshes unchanged timestamps", async () => {
	const dir = await mkdtemp(join(tmpdir(), "sync-fence-"));
	const sourceId = crypto.randomUUID(),
		mediaId = crypto.randomUUID(),
		filePath = "one.png";
	try {
		await writeFile(join(dir, filePath), "image");
		await db.insert(mediaSources).values({
			id: sourceId,
			name: sourceId,
			type: "local",
			connectionInfo: { path: dir },
		});
		await db.insert(medias).values({
			id: mediaId,
			mediaSourceId: sourceId,
			filePath,
			fileName: filePath,
			mediaType: "image",
			width: 10,
			height: 10,
			modifiedAt: new Date(0),
		});
		const first = await recordSourceChange(db, sourceId, filePath, "upsert");
		const second = await recordSourceChange(db, sourceId, filePath, "upsert");
		const width = async () =>
			(await db.select().from(medias).where(eq(medias.id, mediaId)))[0].width;
		await acknowledgeSourceChange(first);
		await refreshChangedMedia(sourceId, mediaId, dir, first);
		expect(await width()).toBe(10);
		await refreshChangedMedia(sourceId, mediaId, dir, second);
		expect(await width()).toBe(20);
		await db
			.update(mediaProcessingStates)
			.set({
				status: "ready",
				availableAt: null,
				completedRevision: mediaProcessingStates.requestedRevision,
			})
			.where(eq(mediaProcessingStates.mediaId, mediaId));
		config.jobs.enableAutoEmbeddingExtraction = true;
		const jobs = () =>
			db
				.select()
				.from(activeRuns)
				.where(eq(activeRuns.mediaSourceId, sourceId));
		// A startup scan after successful watcher processing must leave ready AI tasks alone.
		expect((await DirectorySyncService.syncMediaSource(sourceId)).success).toBe(
			true,
		);
		expect(await jobs()).toEqual([]);
		await requestMediaProcessing(sourceId, mediaId, {
			refresh: true,
			repairOnly: true,
		});
		expect(await jobs()).toEqual([]);
		const repaired = await db
			.select()
			.from(mediaProcessingStates)
			.where(eq(mediaProcessingStates.mediaId, mediaId));
		for (const kind of ["tagging", "ccip"])
			expect(repaired.find((row) => row.taskKind === kind)?.status).toBe(
				"ready",
			);
		await db
			.update(mediaProcessingStates)
			.set({
				status: "ready",
				availableAt: null,
				completedRevision: mediaProcessingStates.requestedRevision,
			})
			.where(eq(mediaProcessingStates.mediaId, mediaId));
		await states.request(mediaId, mediaTask("ccip", config), undefined, true);
		const oldClaim = await states.claim(["ccip"], undefined, mediaId);
		if (!oldClaim) throw new Error("Expected active CCIP claim");
		const latest = await recordSourceChange(db, sourceId, filePath, "upsert");
		const scan = await beginScan(sourceId);
		if (!scan) throw new Error("Expected scan");
		try {
			await refreshChangedMedia(sourceId, mediaId, dir, latest, scan);
			expect(
				await applySourceChange(latest, async () => {
					throw new Error("Delayed callback ran");
				}),
			).toBe(false);
			await scan.persist("idle", async () => {});
		} finally {
			await scan.stop();
		}
		expect(
			await states.complete(oldClaim, async () => {
				throw new Error("Published stale CCIP result");
			}),
		).toBe(false);
		expect((await DirectorySyncService.syncMediaSource(sourceId)).success).toBe(
			true,
		);
		const tasks = await db
			.select()
			.from(mediaProcessingStates)
			.where(eq(mediaProcessingStates.mediaId, mediaId));
		expect(await jobs()).toMatchObject([
			{ type: "extract_embedding_vector", payload: { mediaId, force: true } },
		]);
		for (const kind of ["thumbnail", "metadata", "ccip", "tagging"])
			expect(tasks.find((row) => row.taskKind === kind)?.status).toBe(
				"pending",
			);
		await db.update(medias).set({ width: 30 }).where(eq(medias.id, mediaId));
		await refreshChangedMedia(sourceId, mediaId, dir, second);
		expect(await width()).toBe(30);
	} finally {
		config.jobs.enableAutoEmbeddingExtraction = false;
		await db.delete(mediaSources).where(eq(mediaSources.id, sourceId));
		await rm(dir, { recursive: true, force: true });
	}
});

it("reads registration progress without renewing a fresh scan and rejects a released owner", async () => {
	const sourceId = crypto.randomUUID();
	await db.insert(mediaSources).values({
		id: sourceId,
		name: sourceId,
		type: "local",
		connectionInfo: { path: tmpdir() },
	});
	const scan = await beginScan(sourceId);
	if (!scan) throw new Error("Expected scan");
	try {
		const [batch] = await db
			.insert(activeRuns)
			.values({
				type: "import_batch_parent",
				status: "in_progress",
				mediaSourceId: sourceId,
				payload: { processed: 8, total: 20, failed: 0 },
			})
			.returning();
		const lease = async () =>
			(
				await db
					.select()
					.from(sourceSyncRuns)
					.where(eq(sourceSyncRuns.sourceId, sourceId))
			)[0].leaseExpiresAt;
		const before = await lease();
		expect(await scan.registrationProgress(batch.id)).toBe(8);
		expect(await lease()).toEqual(before);
		await scan.persist("idle", async () => {});
		await expect(scan.registrationProgress(batch.id)).rejects.toThrow(
			"Directory sync lease lost",
		);
	} finally {
		await scan.stop();
		await db.delete(mediaSources).where(eq(mediaSources.id, sourceId));
	}
});
