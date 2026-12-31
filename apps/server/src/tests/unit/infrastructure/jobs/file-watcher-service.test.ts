import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
	fileIdentity,
	rememberPublication,
} from "@solid-imager/backend/storage/publication";
import { acknowledgeSourceChange } from "@solid-imager/backend/services/source-sync-lease";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { refreshChangedMedia } from "@solid-imager/backend/services/refresh-changed-media";
vi.mock("@solid-imager/backend/services/refresh-changed-media", () => ({
	refreshChangedMedia: vi.fn(),
}));
import { FileWatcherManager } from "@solid-imager/backend/jobs/file-watcher-manager";
import { FileWatcherService } from "@solid-imager/backend/jobs/file-watcher-service";
import {
	DrizzleSourceRepository,
	MediaRepository,
} from "@solid-imager/backend/db/repositories";
import { DirectorySyncService } from "@solid-imager/backend/services/directory-sync-service";
import { MediaProcessingService } from "@solid-imager/backend/services/media-processing-service";

vi.mock(
	"@solid-imager/backend/jobs/file-watcher-manager",
	async (importOriginal) => {
		const actual =
			await importOriginal<
				typeof import("@solid-imager/backend/jobs/file-watcher-manager")
			>();
		return {
			FileWatcherManager: { ...actual.FileWatcherManager, start: vi.fn() },
		};
	},
);
vi.mock("@solid-imager/backend/db/repositories", () => ({
	DrizzleSourceRepository: { findAll: vi.fn(), findById: vi.fn() },
	MediaRepository: { findByPath: vi.fn() },
}));
vi.mock("@solid-imager/backend/services/directory-sync-service", () => ({
	DirectorySyncService: { syncMediaSource: vi.fn() },
}));

vi.mock("@solid-imager/backend/services/media-processing-service", () => ({
	MediaProcessingService: { registerAndProcess: vi.fn() },
}));
vi.mock("@solid-imager/backend/services/ccip-vector-service", () => ({
	ccipVectorService: {},
}));
vi.mock("@solid-imager/backend/storage/server-media-storage", () => ({
	ServerMediaStorage: {},
}));
vi.mock("@solid-imager/backend/service-registry", () => ({ services: {} }));
vi.mock("@solid-imager/backend/events/realtime-event-bus", () => ({
	RealtimeEventBus: {},
}));
vi.mock("@solid-imager/backend/jobs/thumbnails", () => ({
	deleteThumbnail: vi.fn(),
}));
vi.mock("@solid-imager/backend/logger", () => ({
	logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

function source(id: string, type: "local" | "s3" = "local") {
	return {
		id,
		name: id,
		description: null,
		type,
		connectionInfo: { path: `/source/${id}` },
		createdAt: new Date(),
		updatedAt: new Date(),
	};
}

function startedGeneration() {
	const generation = vi.mocked(FileWatcherManager.start).mock.calls[0]?.[3];
	if (generation === undefined)
		throw new Error("No watcher start was recorded");
	return generation;
}

describe("source monitoring on startup", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		vi.mocked(FileWatcherManager.start).mockResolvedValue(true);
	});

	it("prepares watchers before rescanning local sources sequentially", async () => {
		const sources = [source("first"), source("remote", "s3"), source("second")];
		vi.mocked(DrizzleSourceRepository.findAll).mockResolvedValue(sources);
		vi.mocked(DrizzleSourceRepository.findById).mockImplementation(
			async (id) => sources.find((item) => item.id === id) ?? null,
		);
		let release!: () => void;
		let syncStarted!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const started = new Promise<void>((resolve) => {
			syncStarted = resolve;
		});
		vi.mocked(DirectorySyncService.syncMediaSource).mockImplementation(
			async (id) => {
				if (id === "first") {
					syncStarted();
					await gate;
				}
				return { sourceId: id, added: 7, deleted: 0, failed: 0, success: true };
			},
		);
		const startup = FileWatcherService.startMonitoringAll();
		try {
			await started;
			expect(DirectorySyncService.syncMediaSource).toHaveBeenCalledTimes(1);
			expect(FileWatcherManager.start).toHaveBeenCalledTimes(1);
		} finally {
			release();
		}
		await startup;
		expect(
			vi
				.mocked(DirectorySyncService.syncMediaSource)
				.mock.calls.map(([id]) => id),
		).toEqual(["first", "second"]);
		expect(FileWatcherManager.start).toHaveBeenCalledTimes(2);
		expect(FileWatcherManager.start).toHaveBeenNthCalledWith(
			1,
			"first",
			"/source/first",
			expect.any(Object),
			expect.any(Number),
		);
		expect(FileWatcherManager.start).toHaveBeenNthCalledWith(
			2,
			"second",
			"/source/second",
			expect.any(Object),
			expect.any(Number),
		);
	});

	it("continues restoring other sources when one source cannot be started", async () => {
		const sources = [source("first"), source("second")];
		vi.mocked(DrizzleSourceRepository.findAll).mockResolvedValue(sources);
		vi.mocked(DrizzleSourceRepository.findById).mockImplementation(
			async (id) => {
				if (id === "first") throw new Error("unavailable");
				return sources[1];
			},
		);
		vi.mocked(DirectorySyncService.syncMediaSource).mockResolvedValue({
			sourceId: "second",
			added: 2,
			deleted: 0,
			failed: 0,
			success: true,
		});
		await FileWatcherService.startMonitoringAll();
		expect(
			DirectorySyncService.syncMediaSource,
		).toHaveBeenCalledExactlyOnceWith(
			"second",
			expect.objectContaining({
				basePath: "/source/second",
				isCurrent: expect.any(Function),
			}),
		);
		expect(FileWatcherManager.start).toHaveBeenCalledExactlyOnceWith(
			"second",
			"/source/second",
			expect.any(Object),
			expect.any(Number),
		);
	});
});

describe("pending monitor requests", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		vi.mocked(FileWatcherManager.start).mockResolvedValue(true);
	});

	it("acknowledges an imported file without scheduling standalone AI but refreshes a replacement", async () => {
		const item = source("import");
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "watch-import-"));
		item.connectionInfo.path = root;
		const name = "download.png";
		const file = path.join(root, name);
		try {
			await fs.writeFile(file, "original");
			const identity = await fileIdentity(file);
			if (!identity) throw new Error("Missing file identity");
			vi.mocked(DrizzleSourceRepository.findById).mockResolvedValue(item);
			vi.mocked(DirectorySyncService.syncMediaSource).mockResolvedValue({
				sourceId: item.id,
				success: true,
				added: 0,
				deleted: 0,
				failed: 0,
			});
			vi.mocked(MediaRepository.findByPath).mockResolvedValue({
				id: "imported",
				mediaSourceId: item.id,
				fileName: name,
				filePath: name,
				mediaType: "image",
				width: 1,
				height: 1,
				fileSize: 8,
				description: null,
				createdAt: new Date(),
				modifiedAt: new Date(),
				indexedAt: new Date(),
				status: "active",
			});
			await FileWatcherService.startMonitoring(item.id);
			const callbacks = vi.mocked(FileWatcherManager.start).mock.calls[0][2];
			rememberPublication(item.id, name, identity);
			await callbacks.onAdd(name);
			expect(acknowledgeSourceChange).toHaveBeenCalledExactlyOnceWith({
				id: item.id,
				filePath: name,
				revision: 1n,
			});
			expect(refreshChangedMedia).not.toHaveBeenCalled();
			expect(MediaProcessingService.registerAndProcess).not.toHaveBeenCalled();

			await callbacks.onChange(name);
			expect(refreshChangedMedia).toHaveBeenCalledTimes(1);
			rememberPublication(item.id, name, identity);
			await fs.rename(file, file + ".old");
			await fs.writeFile(file, "replaced");
			await callbacks.onAdd(name);
			expect(refreshChangedMedia).toHaveBeenCalledTimes(2);
		} finally {
			await FileWatcherService.stopMonitoring(item.id);
			await fs.rm(root, { recursive: true, force: true });
		}
	});

	it.each(["complete", "partial"] as const)(
		"replays buffered additions and deduplicates committed registrations after a %s sync",
		async (outcome) => {
			const item = source("buffered-events");
			vi.mocked(DrizzleSourceRepository.findById).mockResolvedValue(item);
			const scanning = Promise.withResolvers<void>();
			const finish = Promise.withResolvers<void>();
			vi.mocked(DirectorySyncService.syncMediaSource).mockImplementationOnce(
				async () => {
					scanning.resolve();
					await finish.promise;
					if (outcome === "partial")
						return {
							sourceId: item.id,
							success: false,
							failureKind: "partial",
							error: "Directory sync failed",
							added: 1,
							deleted: 0,
							failed: 1,
						};
					return {
						sourceId: item.id,
						success: true,
						added: 1,
						deleted: 0,
						failed: 0,
					};
				},
			);
			const starting = FileWatcherService.startMonitoring(item.id);
			await scanning.promise;
			const callbacks = vi.mocked(FileWatcherManager.start).mock.calls[0][2];
			await callbacks.onAdd("scan-registered.png");
			await callbacks.onAdd("late.png");
			expect(MediaProcessingService.registerAndProcess).not.toHaveBeenCalled();
			vi.mocked(MediaRepository.findByPath)
				.mockResolvedValueOnce({
					id: "existing",
					mediaSourceId: item.id,
					fileName: "scan-registered.png",
					filePath: "scan-registered.png",
					mediaType: "image",
					width: 1,
					height: 1,
					fileSize: 1,
					description: null,
					createdAt: new Date(),
					modifiedAt: new Date(),
					indexedAt: new Date(),
					status: "active",
				})
				.mockResolvedValue(null);
			finish.resolve();
			await starting;
			expect(
				MediaProcessingService.registerAndProcess,
			).toHaveBeenCalledExactlyOnceWith(item.id, "late.png");
			expect(refreshChangedMedia).toHaveBeenCalledExactlyOnceWith(
				item.id,
				"existing",
				item.connectionInfo.path,
				expect.objectContaining({
					filePath: "scan-registered.png",
					revision: 1n,
				}),
			);
			vi.mocked(acknowledgeSourceChange).mockClear();
			vi.mocked(
				MediaProcessingService.registerAndProcess,
			).mockRejectedValueOnce(new Error("registration failed"));
			await callbacks.onAdd("failed.png");
			expect(acknowledgeSourceChange).not.toHaveBeenCalled();
			await callbacks.onAdd("live.png");
			expect(acknowledgeSourceChange).toHaveBeenCalledExactlyOnceWith({
				id: item.id,
				filePath: "live.png",
				revision: 1n,
			});
			expect(
				MediaProcessingService.registerAndProcess,
			).toHaveBeenLastCalledWith(item.id, "live.png");
			await FileWatcherService.stopMonitoring(item.id);
		},
	);

	it.each(["result", "throw"])(
		"closes a prepared watcher and discards events when sync fails via %s",
		async (failure) => {
			const item = source(`failed-sync-${failure}`);
			vi.mocked(DrizzleSourceRepository.findById).mockResolvedValue(item);
			vi.mocked(DirectorySyncService.syncMediaSource).mockImplementationOnce(
				async () => {
					await vi
						.mocked(FileWatcherManager.start)
						.mock.calls[0][2].onAdd("uncommitted.png");
					if (failure === "throw") throw new Error("failed sync");
					return {
						sourceId: item.id,
						success: false,
						failureKind: "fatal",
						added: 0,
						deleted: 0,
						failed: 1,
						error: "failed sync",
					};
				},
			);
			await FileWatcherService.startMonitoring(item.id);
			expect(MediaProcessingService.registerAndProcess).not.toHaveBeenCalled();
			const generation = startedGeneration();
			expect(FileWatcherManager.isCurrentStart(item.id, generation)).toBe(
				false,
			);
		},
	);

	it("does not scan when the watcher fails to become ready", async () => {
		const item = source("failed-ready");
		vi.mocked(DrizzleSourceRepository.findById).mockResolvedValue(item);
		vi.mocked(FileWatcherManager.start).mockResolvedValueOnce(false);
		await FileWatcherService.startMonitoring(item.id);
		expect(DirectorySyncService.syncMediaSource).not.toHaveBeenCalled();
		expect(
			FileWatcherManager.isCurrentStart(item.id, startedGeneration()),
		).toBe(false);
	});

	it("does not recreate a watcher after stop completes during the initial scan", async () => {
		const item = source("stop-during-sync");
		vi.mocked(DrizzleSourceRepository.findById).mockResolvedValue(item);
		const scan =
			Promise.withResolvers<
				Awaited<ReturnType<typeof DirectorySyncService.syncMediaSource>>
			>();
		vi.mocked(DirectorySyncService.syncMediaSource).mockReturnValueOnce(
			scan.promise,
		);
		const starting = FileWatcherService.startMonitoring(item.id);
		await vi.waitFor(() =>
			expect(DirectorySyncService.syncMediaSource).toHaveBeenCalled(),
		);
		await FileWatcherService.stopMonitoring(item.id);
		scan.resolve({
			sourceId: item.id,
			success: true,
			added: 0,
			deleted: 0,
			failed: 0,
		});
		await starting;
		expect(FileWatcherManager.start).toHaveBeenCalledTimes(1);
		expect(
			FileWatcherManager.isCurrentStart(item.id, startedGeneration()),
		).toBe(false);
	});

	it("closes a prepared watcher when the source is deleted before scanning", async () => {
		const item = source("deleted-during-sync");
		vi.mocked(DrizzleSourceRepository.findById)
			.mockResolvedValueOnce(item)
			.mockResolvedValueOnce(null);
		vi.mocked(DirectorySyncService.syncMediaSource).mockResolvedValueOnce({
			sourceId: item.id,
			success: true,
			added: 0,
			deleted: 0,
			failed: 0,
		});
		await FileWatcherService.startMonitoring(item.id);
		expect(DirectorySyncService.syncMediaSource).not.toHaveBeenCalled();
		expect(
			FileWatcherManager.isCurrentStart(item.id, startedGeneration()),
		).toBe(false);
	});

	it("ignores an earlier scan completion after a new start chooses another path", async () => {
		const item = source("reconfigure-during-sync");
		vi.mocked(DrizzleSourceRepository.findById).mockResolvedValue(item);
		const scan =
			Promise.withResolvers<
				Awaited<ReturnType<typeof DirectorySyncService.syncMediaSource>>
			>();
		vi.mocked(DirectorySyncService.syncMediaSource)
			.mockReturnValueOnce(scan.promise)
			.mockResolvedValue({
				sourceId: item.id,
				success: true,
				added: 0,
				deleted: 0,
				failed: 0,
			});
		const first = FileWatcherService.startMonitoring(item.id);
		await vi.waitFor(() =>
			expect(DirectorySyncService.syncMediaSource).toHaveBeenCalled(),
		);
		vi.mocked(DrizzleSourceRepository.findById).mockResolvedValue({
			...item,
			connectionInfo: { path: "/new-path" },
		});
		await FileWatcherService.startMonitoring(item.id);
		scan.resolve({
			sourceId: item.id,
			success: true,
			added: 0,
			deleted: 0,
			failed: 0,
		});
		await first;
		expect(FileWatcherManager.start).toHaveBeenCalledTimes(2);
		expect(FileWatcherManager.start).toHaveBeenLastCalledWith(
			item.id,
			"/new-path",
			expect.any(Object),
			expect.any(Number),
		);
	});
});

vi.mock("@solid-imager/backend/services/source-sync-lease", () => ({
	acknowledgeSourceChange: vi.fn(),
	markSourcePath: async (id: string, filePath: string) => ({
		id,
		filePath,
		revision: 1n,
	}),
	applySourceChange: async (_change: unknown, work: () => Promise<void>) => {
		await work();
		return true;
	},
	beginScan: async () => ({
		dirtyPaths: async () => [],
		stop: vi.fn(),
		renew: vi.fn(),
		guarded: (work: () => Promise<void>) => work(),
		persist: (_status: string, work: () => Promise<void>) => work(),
	}),
}));
