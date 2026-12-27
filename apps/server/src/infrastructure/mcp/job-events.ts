import "@solid-imager/core/ark-config";
import { EventsExtension } from "@modelcontextprotocol/server/ext/events";
import { type } from "arktype";
import { RealtimeEventBus } from "@solid-imager/backend/events/realtime-event-bus";
import { logger } from "@solid-imager/backend/logger";

const payloadSchema = type({ jobId: "string.uuid" });
const eventInputSchema = type({ "+": "reject", "jobId?": "string.uuid" });

// Share one extension across the per-request MCP servers and one live bus
// listener per active event type. Never replay notifications from before access.
export function createJobEvents(isEnabled: () => boolean) {
	const events = new EventsExtension({ maxSubscriptions: 100 });
	for (const status of ["completed", "failed"] as const) {
		let subscribers = 0;
		let unsubscribe: (() => void) | undefined;
		const handle = events.registerEvent(`job.${status}`, {
			emitOnly: true,
			replay: false,
			delivery: { poll: false, webhook: false },
			inputSchema: eventInputSchema,
			payloadSchema,
			match: (_ctx, event, args) =>
				isEnabled() && (!args.jobId || args.jobId === event.data.jobId),
			onSubscribe() {
				if (++subscribers !== 1) return;
				unsubscribe = RealtimeEventBus.subscribeToJobs((event) => {
					if (
						event.event !== `job-${status}` ||
						!isEnabled() ||
						("importBatchId" in event.data && event.data.importBatchId)
					)
						return;
					const data = payloadSchema(event.data);
					if (data instanceof type.errors) return;
					void handle.emit({ data }).catch((err) => {
						logger.warn({ err }, "MCP job event delivery failed");
					});
				}, false);
			},
			onUnsubscribe() {
				if (--subscribers !== 0) return;
				unsubscribe?.();
				unsubscribe = undefined;
			},
		});
	}
	return events;
}
