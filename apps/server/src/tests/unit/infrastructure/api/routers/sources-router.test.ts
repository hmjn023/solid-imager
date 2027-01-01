import {
	sourceExportJobPayloadSchema,
	sourceExportScopeSchema,
} from "@solid-imager/core/jobs";
import { type } from "arktype";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sourcesRouter } from "@solid-imager/backend/api/routers/sources-router";
import { DirectorySyncService } from "@solid-imager/backend/services/directory-sync-service";
import { FileWatcherService } from "@solid-imager/backend/jobs/file-watcher-service";
import { MediaSourceService } from "@solid-imager/backend/services/media-source-service";
import { processSourceExportJob } from "@solid-imager/backend/services/source-transfer-job-service";
import { BackupService } from "@solid-imager/backend/services/backup-service";

const { mockCreateJob, mockFetchSourceById } = vi.hoisted(() => ({
	mockCreateJob: vi.fn(),
	mockFetchSourceById: vi.fn(),
}));

vi.mock("@solid-imager/backend/api/routers/jobs-router", () => ({
	toJobDto: vi.fn((job: unknown) => job),
}));
vi.mock("@solid-imager/backend/services/directory-sync-service", () => ({
	DirectorySyncService: { syncMediaSource: vi.fn() },
}));
vi.mock("@solid-imager/backend/jobs/file-watcher-service", () => ({
	FileWatcherService: {
		sync: (id: string) => DirectorySyncService.syncMediaSource(id),
		stopMonitoring: vi.fn(),
		startMonitoring: vi.fn(),
	},
}));
vi.mock("@solid-imager/backend/services/media-source-service", () => ({
	MediaSourceService: {
		deleteSource: vi.fn(),
		fetchSourceById: mockFetchSourceById,
	},
}));
vi.mock("@solid-imager/backend/services/job-transfer-storage", () => ({
	persistJobInput: vi.fn(),
	getJobTransferRoot: vi.fn(() => "/tmp/job-transfer"),
	getArtifactMetadata: vi.fn((key: string, sourceId: string, mode: string) => ({
		path: `/tmp/${key}.${mode}`,
		fileName: `${sourceId}.${mode}`,
		contentType: mode === "tar" ? "application/x-tar" : "application/x-ndjson",
	})),
	getArtifactPartialPath: vi.fn(
		(key: string, mode: string) => `/tmp/${key}.${mode}.part`,
	),
	isJobTransferPath: vi.fn(() => true),
	removeJobTransferFile: vi.fn(async () => {}),
}));
vi.mock("@solid-imager/backend/service-registry", () => ({
	services: {
		getJobRepository: () => ({ create: mockCreateJob }),
	},
}));
vi.mock("@solid-imager/backend/db/repositories", () => ({
	allocateJobId: vi.fn(),
}));
vi.mock("@solid-imager/backend/logger", () => ({ logger: { error: vi.fn() } }));

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
beforeEach(() => vi.clearAllMocks());

describe("source sync RPC outcomes", () => {
	it.each(["partial", "fatal"] as const)(
		"preserves %s failure outcomes and committed counts from a fulfilled scan",
		async (failureKind) => {
			vi.mocked(DirectorySyncService.syncMediaSource)
				.mockResolvedValueOnce({
					sourceId: first,
					success: false,
					failureKind,
					added: 2,
					deleted: 1,
					failed: 1,
					error: "Directory sync failed",
				})
				.mockResolvedValueOnce({
					sourceId: second,
					success: true,
					added: 3,
					deleted: 0,
					failed: 0,
				});
			const { results } = await call(sourcesRouter.sync, {
				ids: [first, second],
			});
			expect(results).toEqual([
				{
					id: first,
					sourceId: first,
					success: false,
					failureKind,
					added: 2,
					deleted: 1,
					failed: 1,
					error: "Directory sync failed",
				},
				{
					id: second,
					sourceId: second,
					success: true,
					added: 3,
					deleted: 0,
					failed: 0,
				},
			]);
		},
	);

	it("does not expose internal paths or credentials when a scan unexpectedly rejects", async () => {
		vi.mocked(DirectorySyncService.syncMediaSource).mockRejectedValueOnce(
			new Error("/private/path password=secret"),
		);
		await expect(call(sourcesRouter.sync, { ids: [first] })).resolves.toEqual({
			results: [
				{
					id: first,
					sourceId: first,
					success: false,
					failureKind: "fatal",
					added: 0,
					deleted: 0,
					failed: 1,
					error: "Directory sync failed",
				},
			],
		});
	});
});

describe("source deletion monitoring fence", () => {
	it("waits for watcher invalidation and handle release before deleting the source", async () => {
		const stopping = Promise.withResolvers<void>();
		vi.mocked(FileWatcherService.stopMonitoring).mockReturnValueOnce(
			stopping.promise,
		);
		const deleting = call(sourcesRouter.delete, { id: first });
		await vi.waitFor(() =>
			expect(FileWatcherService.stopMonitoring).toHaveBeenCalledWith(first),
		);
		expect(MediaSourceService.deleteSource).not.toHaveBeenCalled();
		stopping.resolve();
		await deleting;
		expect(MediaSourceService.deleteSource).toHaveBeenCalledExactlyOnceWith(
			first,
		);
	});

	it("restores monitoring if the database rejects deletion", async () => {
		vi.mocked(MediaSourceService.deleteSource).mockRejectedValueOnce(
			new Error("write failed"),
		);
		await expect(call(sourcesRouter.delete, { id: first })).rejects.toThrow(
			"write failed",
		);
		expect(FileWatcherService.startMonitoring).toHaveBeenCalledExactlyOnceWith(
			first,
		);
	});

	it("keeps the source when handle release fails so stop can be retried", async () => {
		vi.mocked(FileWatcherService.stopMonitoring).mockRejectedValueOnce(
			new Error("close failed"),
		);
		await expect(call(sourcesRouter.delete, { id: first })).rejects.toThrow(
			"close failed",
		);
		expect(MediaSourceService.deleteSource).not.toHaveBeenCalled();
	});
});

describe("source enqueueExport scoped payload & validation", () => {
	const createdJob = {
		id: "33333333-3333-4333-8333-333333333333",
		type: "source_export",
		mediaSourceId: first,
		status: "pending" as const,
		createdAt: new Date(),
		updatedAt: new Date(),
		parentId: null,
		error: null,
		cancelRequestedAt: null,
		cancelledAt: null,
		attemptCount: 0,
		startedAt: null,
		finishedAt: null,
		targetMediaId: null,
		targetMediaModifiedAt: null,
		progress: null,
		artifact: null,
	};

	it("defaults to ndjson with includeImages false and keeps omitted scope/provenance unset", async () => {
		mockFetchSourceById.mockResolvedValueOnce([{ id: first }]);
		mockCreateJob.mockResolvedValueOnce(createdJob);
		await call(sourcesRouter.enqueueExport, { id: first });
		expect(mockCreateJob).toHaveBeenCalledExactlyOnceWith({
			type: "source_export",
			mediaSourceId: first,
			payload: {
				mode: "ndjson",
				includeImages: false,
			},
		});
	});

	it("forwards empty mediaIds scope, search scope, and provenance filter to the export job", async () => {
		mockFetchSourceById.mockResolvedValue([{ id: first }]);
		mockCreateJob.mockResolvedValue(createdJob);

		await call(sourcesRouter.enqueueExport, {
			id: first,
			mode: "tar",
			scope: { type: "mediaIds", mediaIds: [] },
		});
		expect(mockCreateJob).toHaveBeenLastCalledWith({
			type: "source_export",
			mediaSourceId: first,
			payload: {
				mode: "tar",
				includeImages: false,
				scope: { type: "mediaIds", mediaIds: [] },
			},
		});

		const condition = {
			type: "group" as const,
			operator: "and" as const,
			children: [
				{
					type: "criterion" as const,
					target: "tag" as const,
					operator: "equals" as const,
					value: "cat",
				},
			],
		};
		const provenance = { sources: ["manual"], tags: ["danbooru"] };
		await call(sourcesRouter.enqueueExport, {
			id: first,
			mode: "ndjson",
			includeImages: false,
			scope: { type: "search", condition },
			provenance,
		});
		expect(mockCreateJob).toHaveBeenLastCalledWith({
			type: "source_export",
			mediaSourceId: first,
			payload: {
				mode: "ndjson",
				includeImages: false,
				scope: {
					type: "search",
					condition: {
						...condition,
						negate: false,
						children: [{ ...condition.children[0], negate: false }],
					},
				},
				provenance,
			},
		});
	});

	it("rejects malformed scope and provenance inputs instead of falling back to full export", async () => {
		const invalidScopes: unknown[] = [
			{ type: "all", mediaIds: [first] },
			{ type: "mediaIds" },
			{ type: "mediaIds", mediaIds: ["not-a-uuid"] },
			{ type: "search" },
			{ type: "unknown" },
			null,
		];
		for (const scope of invalidScopes) {
			const result = sourceExportScopeSchema(scope);
			expect(result instanceof type.errors).toBe(true);
		}
		await expect(
			call(sourcesRouter.enqueueExport, {
				id: first,
				scope: { type: "mediaIds", mediaIds: ["not-a-uuid"] },
			}),
		).rejects.toThrow();
		expect(mockCreateJob).not.toHaveBeenCalled();

		// Legacy payloads remain valid.
		expect(
			sourceExportJobPayloadSchema({
				mode: "ndjson",
				includeImages: false,
			}) instanceof type.errors,
		).toBe(false);

		// Unknown provenance field is rejected.
		expect(
			sourceExportJobPayloadSchema({
				mode: "ndjson",
				includeImages: false,
				provenance: { source: ["manual"] },
			}) instanceof type.errors,
		).toBe(true);

		// Empty string provenance entries are rejected.
		expect(
			sourceExportJobPayloadSchema({
				mode: "ndjson",
				includeImages: false,
				provenance: { tags: [""] },
			}) instanceof type.errors,
		).toBe(true);

		// mediaIds exceeding MAX_SOURCE_EXPORT_MEDIA_IDS (50,000) is rejected.
		expect(
			sourceExportScopeSchema({
				type: "mediaIds",
				mediaIds: Array.from({ length: 50_001 }, () => first),
			}) instanceof type.errors,
		).toBe(true);
	});

	it("forwards scope and provenance from the job payload into BackupService.createDump", async () => {
		const dumpSpy = vi
			.spyOn(BackupService, "createDump")
			.mockResolvedValueOnce(new Blob([]).stream());
		try {
			const scope = { type: "mediaIds" as const, mediaIds: [second] };
			const provenance = { ips: ["manual"] };
			await processSourceExportJob(
				{
					...createdJob,
					claimToken: "claim-1",
					result: null,
					payload: {
						mode: "ndjson",
						includeImages: false,
						scope,
						provenance,
					},
				},
				{},
			);
			expect(dumpSpy).toHaveBeenCalledExactlyOnceWith(first, "ndjson", {
				includeImages: false,
				jobId: createdJob.id,
				scope,
				provenance,
			});
		} finally {
			dumpSpy.mockRestore();
		}
	});
});
