import type { JobEvent } from "@solid-imager/core/events";
import { isRecord } from "@solid-imager/core/utils";
import { ORPCError, streamToEventIterator } from "@orpc/client";

// Match the backend replay window so a fast batch can finish before the view subscribes.
export function createJobEvents() {
	const listeners = new Set<(event: JobEvent) => void>();
	const recent: { time: number; event: JobEvent }[] = [];
	function publish(event: JobEvent) {
		recent.push({ event, time: Date.now() });
		if (recent.length > 100) recent.shift();
		for (const listener of listeners) listener(event);
	}
	function open(signal: AbortSignal | undefined, input: unknown) {
		const since = isRecord(input) ? input.replaySince : undefined;
		if (
			input !== undefined &&
			(!isRecord(input) ||
				(since !== undefined &&
					(typeof since !== "number" ||
						!Number.isSafeInteger(since) ||
						since < 0)))
		)
			throw new ORPCError("BAD_REQUEST");
		const from = Math.max(
			Date.now() - 60000,
			typeof since === "number" ? since : 0,
		);
		let cleanup: () => void;
		return streamToEventIterator(
			new ReadableStream<JobEvent>({
				start(controller) {
					const listener = (event: JobEvent) => controller.enqueue(event);
					const abort = () => {
						cleanup();
						controller.close();
					};
					cleanup = () => {
						listeners.delete(listener);
						signal?.removeEventListener("abort", abort);
					};
					signal?.addEventListener("abort", abort, { once: true });
					for (const item of recent)
						if (item.time >= from) listener(item.event);
					listeners.add(listener);
				},
				cancel() {
					cleanup();
				},
			}),
		);
	}
	return { publish, open };
}
