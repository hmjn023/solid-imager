import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@solid-imager/core/jobs";

const processBatchCcipDispatchJob = vi.fn();
const processBulkTaggingDispatchJob = vi.fn();
const processThumbnailGenerationJob = vi.fn();
const processCharacterClusteringJob = vi.fn();
const clusteringRepository = {};
vi.doMock("~/infrastructure/services/character-clustering-job-service", () => ({
	processCharacterClusteringJob,
}));
vi.doMock("~/infrastructure/service-registry", () => ({
	services: { getJobRepository: () => clusteringRepository },
}));

vi.doMock("~/infrastructure/jobs/ccip-jobs", () => ({
	processBatchCcipDispatchJob,
}));

vi.doMock("~/infrastructure/jobs/tagging-jobs", () => ({
	processBulkTaggingDispatchJob,
	processAutoTaggingJob: vi.fn(),
}));

vi.doMock("~/infrastructure/jobs/thumbnails", () => ({
	deleteThumbnail: vi.fn(),
	processThumbnailGenerationJob,
}));

const { configureThumbnailJobHandlers, processJob } =
	await import("~/infrastructure/services/job-dispatch-service");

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
		expect(processBatchCcipDispatchJob).toHaveBeenCalledWith(job, signal);
	});

	it("allows bulk_tagging_dispatch without mediaSourceId", async () => {
		const job = createJob("bulk_tagging_dispatch", null);
		processBulkTaggingDispatchJob.mockResolvedValueOnce(undefined);

		await expect(processJob(job)).resolves.toBeUndefined();
		expect(processBulkTaggingDispatchJob).toHaveBeenCalledWith(job);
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
		processThumbnailGenerationJob.mockResolvedValueOnce(undefined);

		await expect(processJob(job)).resolves.toBeUndefined();
		expect(processThumbnailGenerationJob).toHaveBeenCalledWith(job);
	});
});
