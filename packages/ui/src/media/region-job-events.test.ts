import { expect, it, vi } from "vitest";
import {
	watchRegionTags,
	handleRegionJobEvent,
	trackRegionTags,
} from "./region-job-events";

it("refreshes both open views on completion and keeps tracking after closing the modal", async () => {
	vi.useFakeTimers();
	const modal = vi.fn(),
		inspector = vi.fn();
	const close = watchRegionTags(modal),
		dispose = watchRegionTags(inspector);
	const get = vi.fn(async () => ({ status: "completed" as const }));
	try {
		trackRegionTags("media", ["first", "second"], { get });
		for (const jobId of ["unrelated", "first", "first"])
			handleRegionJobEvent({ event: "job-completed", data: { jobId } });
		expect(modal.mock.calls).toEqual([["media"]]);
		expect(inspector.mock.calls).toEqual([["media"]]);
		close();
		await vi.advanceTimersByTimeAsync(5000);
		expect(get).toHaveBeenCalledExactlyOnceWith({ id: "second" });
		expect(inspector.mock.calls).toEqual([["media"], ["media"]]);
		expect(modal).toHaveBeenCalledTimes(1);
	} finally {
		close();
		dispose();
		vi.useRealTimers();
	}
});
