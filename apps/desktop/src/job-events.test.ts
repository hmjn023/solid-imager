import { it, expect, vi } from "vitest";
import { createDesktopClient } from "./ipc";
import { createJobEvents } from "./job-events";

it("replays recent job progress and tears down each consumer independently", async () => {
	const events = createJobEvents();
	const request = vi.fn();
	const client = createDesktopClient(request, events);
	const abort = new AbortController();
	const jobId = crypto.randomUUID();
	const tick = {
		event: "job-progress" as const,
		data: { jobId, processed: 1, total: 2 },
	};
	events.publish(tick);
	const first = await client.jobs.events(undefined, { signal: abort.signal });
	const second = await client.jobs.events({ replaySince: Date.now() + 10000 });
	expect((await first.next()).value).toEqual(tick);
	const waiting = first.next();
	abort.abort();
	expect((await waiting).done).toBe(true);
	const cancelled = { event: "job-cancelled" as const, data: { jobId } };
	events.publish(cancelled);
	expect((await second.next()).value).toEqual(cancelled);
	await second.return?.();
	events.publish(tick);
	expect(request).not.toHaveBeenCalled();
});
