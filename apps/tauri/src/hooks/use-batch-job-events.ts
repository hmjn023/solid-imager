import {
	type ManagerJobHandlers,
	type UseBatchJobEventsOptions,
	useBatchJobEvents as useBatchJobEventsShared,
} from "@solid-imager/ui/jobs";
import type { Accessor } from "solid-js";
import { orpc } from "~/orpc-client";

export function useBatchJobEvents(
	activeJobId: Accessor<string | null>,
	handlers: ManagerJobHandlers,
	options?: UseBatchJobEventsOptions,
) {
	useBatchJobEventsShared(
		activeJobId,
		handlers,
		(signal) => orpc.jobs.events(undefined, { signal }),
		options,
	);
}
