import type { Job } from "@solid-imager/core/jobs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	clearBatchProgress,
	notifyBatchState,
} from "@solid-imager/backend/events/batch-state";
import { notifyJob } from "@solid-imager/backend/events/state-notifications";
import { readImportProgress } from "@solid-imager/backend/services/job-batch-targets";

vi.mock("@solid-imager/backend/events/state-notifications", () => ({
	notifyJob: vi.fn(),
}));
vi.mock("@solid-imager/backend/services/job-batch-targets", () => ({
	readImportProgress: vi.fn(),
}));

function batch(id: string) {
	const job: Job = {
		id,
		type: "import_batch_parent",
		status: "in_progress",
		parentId: null,
		mediaSourceId: null,
		createdAt: new Date(),
		updatedAt: new Date(),
		payload: { processed: 0, failed: 0, total: 10 },
		result: null,
		error: null,
	};
	return { job, findById: async () => job };
}

describe("batch progress notifications", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.mocked(readImportProgress).mockResolvedValue({
			payload: batch("a").job.payload,
			importWork: undefined,
		});
	});

	afterEach(() => {
		clearBatchProgress("a");
		clearBatchProgress("b");
		vi.useRealTimers();
		vi.resetAllMocks();
	});

	it("publishes creation immediately and re-reads persisted counts after a burst", async () => {
		const repo = batch("a");
		await notifyBatchState(repo, "a", { created: true });
		expect(notifyJob).toHaveBeenCalledWith(
			"job-progress",
			expect.objectContaining({ created: true, processed: 0 }),
		);
		await Promise.all(
			Array.from({ length: 50 }, () => notifyBatchState(repo, "a")),
		);
		await vi.advanceTimersByTimeAsync(999);
		expect(readImportProgress).toHaveBeenCalledTimes(1);
		const counts = { processed: 5, failed: 1, cancelled: 2, total: 10 };
		const importWork = { settled: 9, total: 14, completionRatio: 0.6 };
		vi.mocked(readImportProgress).mockResolvedValue({
			payload: counts,
			importWork,
		});
		await vi.advanceTimersByTimeAsync(1);
		expect(notifyJob).toHaveBeenLastCalledWith("job-progress", {
			jobId: "a",
			...counts,
			importWork,
		});
		await vi.advanceTimersByTimeAsync(5000);
		expect(readImportProgress).toHaveBeenCalledTimes(2);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("keeps batches independent and leaves other job types unthrottled", async () => {
		const a = batch("a");
		await notifyBatchState(a, "a");
		await notifyBatchState(batch("b"), "b");
		const other = batch("c");
		other.job.type = "bulk_tagging_parent";
		await notifyBatchState(other, "c");
		await notifyBatchState(other, "c");
		expect(readImportProgress).toHaveBeenCalledTimes(2);
		expect(notifyJob).toHaveBeenCalledTimes(4);
	});

	it.each(["completed", "failed", "cancelled"] as const)(
		"publishes %s immediately and drops pending refreshes",
		async (status) => {
			const repo = batch("a");
			await notifyBatchState(repo, "a");
			await notifyBatchState(repo, "a");
			repo.job.status = status;
			await notifyBatchState(repo, "a");
			expect(notifyJob).toHaveBeenLastCalledWith(
				"job-" + status,
				expect.objectContaining({ jobId: "a" }),
			);
			await vi.advanceTimersByTimeAsync(2000);
			expect(notifyJob).toHaveBeenCalledTimes(2);
			expect(readImportProgress).toHaveBeenCalledTimes(1);
		},
	);

	it("discards a slow query after cancellation and coalesces changes while it runs", async () => {
		const repo = batch("a");
		const query =
			Promise.withResolvers<Awaited<ReturnType<typeof readImportProgress>>>();
		vi.mocked(readImportProgress).mockReturnValueOnce(query.promise);
		const first = notifyBatchState(repo, "a");
		await notifyBatchState(repo, "a");
		await vi.advanceTimersByTimeAsync(2000);
		expect(readImportProgress).toHaveBeenCalledTimes(1);
		clearBatchProgress("a");
		query.resolve({ payload: repo.job.payload, importWork: undefined });
		await first;
		expect(notifyJob).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});
});
