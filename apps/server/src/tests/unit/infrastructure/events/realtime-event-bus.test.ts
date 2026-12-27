import { sourceEventSchema } from "@solid-imager/core/events";
import { type } from "arktype";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RealtimeEventBus } from "@solid-imager/backend/events/realtime-event-bus";

const cleanups: Array<() => void> = [];

afterEach(() => {
	for (const cleanup of cleanups.splice(0)) {
		cleanup();
	}
});

describe("RealtimeEventBus", () => {
	it("delivers a validated source event to source and wildcard subscribers", () => {
		const sourceListener = vi.fn();
		const wildcardListener = vi.fn();
		cleanups.push(
			RealtimeEventBus.subscribeToSource("source-1", sourceListener),
			RealtimeEventBus.subscribeToSource("*", wildcardListener),
		);

		RealtimeEventBus.publishSource("source-1", "media-added", {
			filePath: "images/new.png",
		});

		const expected = {
			event: "media-added",
			data: { filePath: "images/new.png" },
		};
		expect(sourceListener).toHaveBeenCalledWith(expected);
		expect(wildcardListener).toHaveBeenCalledWith(expected);
	});

	it("rejects an invalid payload before publishing", () => {
		const listener = vi.fn();
		cleanups.push(RealtimeEventBus.subscribeToSource("source-1", listener));

		expect(() =>
			RealtimeEventBus.publishSource("source-1", "thumbnail-generated", {
				// The cast deliberately exercises runtime validation at the boundary.
				mediaId: "not-a-uuid",
			}),
		).toThrow();
		expect(listener).not.toHaveBeenCalled();
	});

	it("requires a media ID for deletion events", () => {
		expect(
			sourceEventSchema({
				event: "media-deleted",
				data: { filePath: "images/deleted.png" },
			}) instanceof type.errors,
		).toBe(true);

		expect(
			sourceEventSchema({
				event: "media-deleted",
				data: {
					filePath: "images/deleted.png",
					mediaId: "11111111-1111-4111-8111-111111111111",
				},
			}) instanceof type.errors,
		).toBe(false);
	});

	it("keeps source, job, and import channels isolated", () => {
		const sourceListener = vi.fn();
		const jobListener = vi.fn();
		const importListener = vi.fn();
		cleanups.push(
			RealtimeEventBus.subscribeToSource("source-1", sourceListener),
			RealtimeEventBus.subscribeToJobs(jobListener),
			RealtimeEventBus.subscribeToImports(importListener),
		);
		jobListener.mockClear();

		RealtimeEventBus.publishJob("job-progress", {
			jobId: "job-1",
			processed: 1,
			total: 2,
		});

		expect(jobListener).toHaveBeenCalledOnce();
		expect(sourceListener).not.toHaveBeenCalled();
		expect(importListener).not.toHaveBeenCalled();
	});

	it.each(["job-completed", "job-failed", "job-cancelled"] as const)(
		"preserves import batch identity through validation and replay of %s",
		(event) => {
			const data = {
				jobId: `import-child-${event}`,
				importBatchId: "00000000-0000-4000-8000-000000000001",
			};
			const live = vi.fn();
			cleanups.push(RealtimeEventBus.subscribeToJobs(live));
			RealtimeEventBus.publishJob(event, data);
			expect(live).toHaveBeenCalledWith({ event, data });
			const replay = vi.fn();
			cleanups.push(RealtimeEventBus.subscribeToJobs(replay));
			expect(replay).toHaveBeenCalledWith({ event, data });
		},
	);

	it("replays recent job events to a late subscriber", () => {
		const event = {
			event: "job-completed" as const,
			data: { jobId: "job-replay", message: "completed" },
		};
		RealtimeEventBus.publishJob(event.event, event.data);

		const listener = vi.fn();
		cleanups.push(RealtimeEventBus.subscribeToJobs(listener));

		expect(listener).toHaveBeenCalledWith(event);
	});

	it("replays events from the start of the snapshot and still delivers live events", () => {
		const now = vi.spyOn(Date, "now");
		try {
			const replaySince = Date.now();
			now.mockReturnValue(replaySince - 1);
			RealtimeEventBus.publishJob("job-completed", {
				jobId: "before-snapshot",
			});
			now.mockReturnValue(replaySince);
			RealtimeEventBus.publishJob("job-completed", {
				jobId: "during-snapshot",
			});

			const listener = vi.fn();
			cleanups.push(RealtimeEventBus.subscribeToJobs(listener, replaySince));
			now.mockReturnValue(replaySince + 1);
			RealtimeEventBus.publishJob("job-completed", { jobId: "live" });

			const jobIds = listener.mock.calls.map(([event]) => event.data.jobId);
			expect(jobIds).not.toContain("before-snapshot");
			expect(jobIds.slice(-2)).toEqual(["during-snapshot", "live"]);
		} finally {
			now.mockRestore();
		}
	});
});

it("does not retain live job events after replay", () => {
	const OriginalSet = globalThis.Set;
	const sets: Set<unknown>[] = [];
	class ObservedSet<T> extends OriginalSet<T> {
		constructor(values?: Iterable<T> | null) {
			super(values);
			sets.push(this);
		}
	}
	vi.stubGlobal("Set", ObservedSet);
	try {
		cleanups.push(RealtimeEventBus.subscribeToJobs(() => {}));
	} finally {
		vi.unstubAllGlobals();
	}
	expect(sets).toHaveLength(1);
	for (let i = 0; i < 2048; i++) {
		RealtimeEventBus.publishJob("job-progress", {
			jobId: `job-${i}`,
			processed: 1,
			total: 1,
		});
	}
	expect(sets[0].size).toBe(0);
});
