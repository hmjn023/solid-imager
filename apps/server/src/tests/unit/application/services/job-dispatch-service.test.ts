import { TraversalError } from "arktype";
import { workerJobSchema } from "@solid-imager/backend/jobs/job-payloads";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@solid-imager/core/jobs";

const processBatchCcipDispatchJob = vi.fn();
const processBulkTaggingDispatchJob = vi.fn();
const processThumbnailGenerationJob = vi.fn();
const processCharacterClusteringJob = vi.fn();
const clusteringRepository = {};
vi.doMock(
	"@solid-imager/backend/services/character-clustering-job-service",
	() => ({
		processCharacterClusteringJob,
	}),
);
vi.doMock("@solid-imager/backend/service-registry", () => ({
	services: { getJobRepository: () => clusteringRepository },
}));

vi.doMock("@solid-imager/backend/jobs/ccip-jobs", () => ({
	processBatchCcipDispatchJob,
}));

vi.doMock("@solid-imager/backend/jobs/tagging-jobs", () => ({
	processBulkTaggingDispatchJob,
	processAutoTaggingJob: vi.fn(),
}));

vi.doMock("@solid-imager/backend/jobs/thumbnails", () => ({
	deleteThumbnail: vi.fn(),
	processThumbnailGenerationJob,
}));

const { configureThumbnailJobHandlers, processJob } =
	await import("@solid-imager/backend/services/job-dispatch-service");

configureThumbnailJobHandlers({
	processThumbnailGenerationJob,
});

function createJob(
	type: Job["type"],
	mediaSourceId: string | null,
	parentId: string | null = null,
): Job {
	return {
		id: "11111111-1111-4111-8111-111111111111",
		type,
		mediaSourceId,
		status: "pending",
		payload: {},
		result: null,
		error: null,
		parentId,
		createdAt: new Date("2026-06-23T00:00:00.000Z"),
		updatedAt: new Date("2026-06-23T00:00:00.000Z"),
	};
}

describe("processJob", () => {
	it("rejects unknown job types instead of reporting successful completion", async () => {
		await expect(
			processJob(
				createJob("unknown_task", "22222222-2222-4222-8222-222222222222"),
			),
		).rejects.toThrow("Unsupported job type");
	});
	beforeEach(() => {
		processCharacterClusteringJob.mockReset();
		processBatchCcipDispatchJob.mockReset();
		processBulkTaggingDispatchJob.mockReset();
		processThumbnailGenerationJob.mockReset();
	});

	it("dispatches global clustering jobs without a source and returns the handler result", async () => {
		const job = createJob("character_clustering", null);
		processCharacterClusteringJob.mockResolvedValueOnce({ success: true });
		await expect(processJob(job)).resolves.toEqual({ success: true });
		expect(processCharacterClusteringJob).toHaveBeenCalledWith(
			job,
			clusteringRepository,
		);
	});

	it("allows batch_ccip_dispatch without mediaSourceId", async () => {
		const job = createJob("batch_ccip_dispatch", null);
		processBatchCcipDispatchJob.mockResolvedValueOnce(undefined);

		const { signal } = new AbortController();
		await expect(processJob(job, signal)).resolves.toBeUndefined();
		expect(processBatchCcipDispatchJob).toHaveBeenCalledWith(
			job,
			signal,
			undefined,
		);
	});

	it("allows bulk_tagging_dispatch without mediaSourceId", async () => {
		const job = createJob("bulk_tagging_dispatch", null);
		processBulkTaggingDispatchJob.mockResolvedValueOnce(undefined);

		await expect(processJob(job)).resolves.toBeUndefined();
		expect(processBulkTaggingDispatchJob).toHaveBeenCalledWith(job, undefined);
	});

	it("rejects other job types without mediaSourceId", async () => {
		const job = createJob("processMedia", null);

		await expect(processJob(job)).rejects.toThrow("missing mediaSourceId");
		expect(processBatchCcipDispatchJob).not.toHaveBeenCalled();
		expect(processBulkTaggingDispatchJob).not.toHaveBeenCalled();
	});

	it("dispatches generate_thumbnail jobs", async () => {
		const job = createJob(
			"generate_thumbnail",
			"22222222-2222-4222-8222-222222222222",
		);
		job.payload = { mediaId: job.id, size: 512 };
		processThumbnailGenerationJob.mockResolvedValueOnce(undefined);

		await expect(processJob(job)).resolves.toBeUndefined();
		expect(processThumbnailGenerationJob).toHaveBeenCalledWith(job);
	});
});

const MEDIA_ID = "11111111-1111-4111-8111-111111111111";
const CONTEXT = {
	importBatchId: MEDIA_ID,
	importTargetId: "22222222-2222-4222-8222-222222222222",
};
const EXAMPLES = {
	tag_dictionary_refresh: { trigger: "manual" },
	character_clustering: {},
	processMedia: { mediaId: MEDIA_ID, sourcePath: "/fixture" },
	import_upload: {
		...CONTEXT,
		uploadInput: {
			attempt: 1,
			expiresAt: 1,
			name: "test",
			mime: "image/png",
			options: {},
		},
	},
	import_register: CONTEXT,
	downloadImage: { targetUrl: "https://example.com/image.png" },
	region_detection: { ...CONTEXT, mediaId: MEDIA_ID },
	region_tagging: { mediaId: MEDIA_ID, id: MEDIA_ID, revision: 1 },
	auto_tagging: { mediaId: MEDIA_ID },
	extract_embedding_vector: { mediaId: MEDIA_ID },
	extract_embedding_batch: {},
	extract_ccip_vector: { mediaIds: [MEDIA_ID] },
	bulk_tagging_dispatch: {},
	batch_ccip_dispatch: {},
	generate_thumbnail: { mediaId: MEDIA_ID, size: 512 },
	source_export: { mode: "tar", includeImages: true },
	source_restore: { mode: "tar", inputPath: "/fixture/test.tar" },
} satisfies Record<(typeof workerJobSchema.infer)["type"], unknown>;

it.each(Object.entries(EXAMPLES))(
	"accepts a valid %s payload and rejects a non-object before dispatch",
	async (type, payload) => {
		const job = createJob(type, MEDIA_ID);
		expect(workerJobSchema.assert({ ...job, payload }).type).toBe(type);
		await expect(processJob({ ...job, payload: null })).rejects.toBeInstanceOf(
			TraversalError,
		);
	},
);
