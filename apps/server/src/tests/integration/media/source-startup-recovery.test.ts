import { MediaProcessingRepository as states } from "@solid-imager/backend/db/repositories";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { initServices } from "~/infrastructure/bootstrap";
import { db } from "@solid-imager/backend/db";
import { activeRuns as jobs } from "@solid-imager/db";
import { mediaSources, medias } from "@solid-imager/db/schema";
import { FileWatcherManager } from "@solid-imager/backend/jobs/file-watcher-manager";
import { FileWatcherService } from "@solid-imager/backend/jobs/file-watcher-service";
import { services } from "@solid-imager/backend/service-registry";
import { MaintenanceService } from "@solid-imager/backend/services/maintenance-service";

vi.mock(
	"@solid-imager/backend/jobs/file-watcher-manager",
	async (importOriginal) => {
		const actual =
			await importOriginal<
				typeof import("@solid-imager/backend/jobs/file-watcher-manager")
			>();
		return {
			FileWatcherManager: {
				...actual.FileWatcherManager,
				start: vi.fn().mockResolvedValue(true),
			},
		};
	},
);

const image = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
	"base64",
);

describe("interrupted source startup recovery", () => {
	let directory: string;
	let sourceId: string;

	beforeAll(initServices);

	beforeEach(async () => {
		directory = await fs.mkdtemp(
			path.join(os.tmpdir(), "solid-imager-source-recovery-"),
		);
		await fs.mkdir(path.join(directory, "sub"));
		await fs.writeFile(path.join(directory, "registered.png"), image);
		await fs.writeFile(path.join(directory, "unregistered.png"), image);
		await fs.writeFile(path.join(directory, "sub", "unregistered.png"), image);
		const source = await services.getSourceRepository().create({
			name: "Interrupted source",
			description: null,
			type: "local",
			connectionInfo: { path: directory },
		});
		sourceId = source.id;
		await services
			.getSourceRepository()
			.update(sourceId, { syncStatus: "syncing" });
		// Simulate a process that stopped after committing just the first media row,
		// before even scheduling its processing stages.
		await services.getMediaRepository().create({
			mediaSourceId: sourceId,
			filePath: "registered.png",
			fileName: "registered.png",
			mediaType: "image",
			width: 1,
			height: 1,
			fileSize: image.byteLength,
			description: null,
			createdAt: new Date(),
			modifiedAt: new Date(),
		});
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		if (sourceId) {
			await db.delete(jobs).where(eq(jobs.mediaSourceId, sourceId));
			await db.delete(mediaSources).where(eq(mediaSources.id, sourceId));
		}
		if (directory) await fs.rm(directory, { recursive: true, force: true });
	});

	it("repairs metadata when the existing import only renders thumbnails", async () => {
		const [media] = await db
			.select()
			.from(medias)
			.where(eq(medias.mediaSourceId, sourceId));
		await services.getJobRepository().create({
			type: "processMedia",
			mediaSourceId: sourceId,
			payload: {
				mediaId: media.id,
				sourcePath: directory,
				skipMetadataExtraction: true,
			},
		});
		vi.spyOn(FileWatcherService, "startMonitoringAll").mockResolvedValueOnce(
			undefined,
		);
		await new MaintenanceService(
			services.getMediaRepository(),
			services.getJobRepository(),
			services.getSourceRepository(),
		).performStartupChecks();
		expect(
			(await states.list(media.id)).map((row) => row.input.task.kind),
		).toEqual(["metadata"]);
	});
	it("restores missing media and processing stages from disk during startup without duplicate registration", async () => {
		const maintenance = new MaintenanceService(
			services.getMediaRepository(),
			services.getJobRepository(),
			services.getSourceRepository(),
		);
		const resume = async () => {
			await FileWatcherService.startMonitoring(sourceId);
		};
		vi.spyOn(FileWatcherService, "startMonitoringAll").mockImplementationOnce(
			resume,
		);
		await maintenance.performStartupChecks();

		const records = await db
			.select()
			.from(medias)
			.where(eq(medias.mediaSourceId, sourceId));
		expect(records.map((record) => record.filePath).sort()).toEqual([
			"registered.png",
			"sub/unregistered.png",
			"unregistered.png",
		]);
		const queued = await db
			.select()
			.from(jobs)
			.where(eq(jobs.mediaSourceId, sourceId));
		const imports = queued.filter((job) => job.type === "processMedia");
		expect(imports).toHaveLength(2);
		const snapshot = () =>
			Promise.all(records.map((record) => states.list(record.id)));
		const initial = await snapshot();
		for (const [index, record] of records.entries()) {
			const rows = initial[index];
			if (record.filePath !== "registered.png") {
				expect(rows).toEqual([]);
				expect(
					imports.filter(
						(job) =>
							job.status === "pending" &&
							job.parentId &&
							typeof job.payload === "object" &&
							job.payload &&
							"mediaId" in job.payload &&
							job.payload.mediaId === record.id,
					),
				).toHaveLength(1);
				continue;
			}
			expect(rows.map((row) => [row.input.task.kind, row.status])).toEqual([
				["metadata", "pending"],
				["thumbnail", "pending"],
			]);
		}
		expect(
			(await services.getSourceRepository().findById(sourceId))?.syncStatus,
		).toBe("idle");
		expect(FileWatcherManager.start).toHaveBeenCalledWith(
			sourceId,
			directory,
			expect.any(Object),
			expect.any(Number),
		);

		vi.spyOn(FileWatcherService, "startMonitoringAll").mockImplementationOnce(
			resume,
		);
		await maintenance.performStartupChecks();
		expect(await snapshot()).toEqual(initial);
		expect(
			await db.select().from(medias).where(eq(medias.mediaSourceId, sourceId)),
		).toHaveLength(3);
		expect(
			await db.select().from(jobs).where(eq(jobs.mediaSourceId, sourceId)),
		).toHaveLength(queued.length);
	});
});
