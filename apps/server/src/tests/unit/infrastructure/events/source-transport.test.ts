import { createRoot } from "solid-js";
import { expect, it, vi } from "vitest";
import { createServerTransport } from "~/hooks/use-media-source-events";

const { close, listen } = vi.hoisted(() => {
	const close = vi.fn();
	return {
		close,
		listen: vi.fn((_handler: () => void, _connect: () => void) => close),
	};
});
vi.mock("@tanstack/solid-router", () => ({
	useLocation: () => () => ({ pathname: "/search" }),
}));
vi.mock("@tanstack/solid-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("~/infrastructure/api-clients/orpc-client", () => ({ orpc: {} }));
vi.mock("@solid-imager/ui/source-events", () => ({
	createSourceEventTransport: () => ({ listen }),
}));

it("waits for the real stream open across hydration and releases idle subscriptions", () => {
	vi.useFakeTimers();
	try {
		createRoot((dispose) => {
			const transport = createServerTransport(() => "*")();
			const initial = vi.fn();
			const connected = vi.fn();
			const unsubscribe = transport.listen(vi.fn(), initial);
			unsubscribe();
			const stop = transport.listen(vi.fn(), connected);
			expect(connected).not.toHaveBeenCalled();
			const connect = listen.mock.calls[0]?.[1];
			if (!connect) throw new Error("Expected a stream subscription");
			connect();
			expect(initial).not.toHaveBeenCalled();
			expect(connected).toHaveBeenCalledTimes(1);
			stop();
			const resume = vi.fn();
			const finish = transport.listen(vi.fn(), resume);
			expect(resume).toHaveBeenCalledTimes(1);
			expect(listen).toHaveBeenCalledTimes(1);
			vi.advanceTimersByTime(30_000);
			expect(close).not.toHaveBeenCalled();
			finish();
			vi.advanceTimersByTime(30_000);
			expect(close).toHaveBeenCalledTimes(1);
			dispose();
		});
	} finally {
		vi.useRealTimers();
	}
});
