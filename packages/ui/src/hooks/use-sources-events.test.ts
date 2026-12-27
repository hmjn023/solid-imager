import { QueryClient } from "@tanstack/solid-query";
import { createRoot, flush } from "solid-js";
import { expect, it, vi } from "vitest";
import { useSourcesEvents, type RawEventHandler } from "./use-sources-events";

vi.mock("../primitives/toast", () => ({ toast: { error: vi.fn() } }));

it("coalesces source refreshes during transfers and clears pending work on disposal", () => {
	vi.useFakeTimers();
	const client = new QueryClient();
	const invalidate = vi.spyOn(client, "invalidateQueries");
	const unsubscribe = vi.fn();
	let send: RawEventHandler | undefined;
	const dispose = createRoot((dispose) => {
		useSourcesEvents({
			queryClient: client,
			queryKey: ["sources"],
			sourceIds: () => [],
			registerEvents(handler) {
				send = handler;
				return unsubscribe;
			},
		});
		return dispose;
	});
	try {
		flush();
		if (!send) throw new Error("Missing subscription");
		for (let i = 0; i < 4; i++)
			send({ event: "media-added", data: { filePath: "image.png" } });
		expect(invalidate).not.toHaveBeenCalled();
		vi.advanceTimersByTime(300);
		expect(invalidate).toHaveBeenCalledExactlyOnceWith({
			queryKey: ["sources"],
		});
		send({ event: "media-added", data: { filePath: "later.png" } });
	} finally {
		dispose();
		flush();
		vi.advanceTimersByTime(300);
		vi.useRealTimers();
	}
	expect(unsubscribe).toHaveBeenCalledOnce();
	expect(invalidate).toHaveBeenCalledOnce();
});
