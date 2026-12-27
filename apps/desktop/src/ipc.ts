import {
	streamToEventIterator,
	createORPCClient,
	ORPCError,
	RPCJsonSerializer,
	type RPCJsonSerialization,
} from "@orpc/client";
import type { ImportEvent } from "@solid-imager/core/events";
import { createJobEvents } from "./job-events";
import type { AppContractClient } from "@solid-imager/core/contract";

export type { DesktopClient } from "./ipc-operations";

type Response =
	| { ok: true; value: RPCJsonSerialization }
	| {
			ok: false;
			code:
				| "BAD_REQUEST"
				| "CONFLICT"
				| "FORBIDDEN"
				| "NOT_FOUND"
				| "INTERNAL_SERVER_ERROR";
	  };
export type RequestApi = (request: {
	path: string[];
	input?: unknown;
}) => Promise<Response>;
export type ProbeReport = {
	edits: true;
	workflows: true;
	search?: { ccip: number; gemma: number; sunset: number[]; lagoon: number[] };
	jobs?: {
		failedThumbnails: number;
		completedThumbnails: number;
		cancelledCcip: number;
	};
	url: string;
	phase: "read" | "write";
	projectId: string;
	mediaId: string;
	thumbnailWidth: number;
	imageWidth: number;
	sources: number;
};

const serializer = new RPCJsonSerializer();

export function createImportEvents() {
	const listeners = new Set<(event: ImportEvent) => void>();
	return {
		publish(event: ImportEvent) {
			for (const listener of listeners) listener(event);
		},
		open(signal?: AbortSignal) {
			let cleanup: () => void;
			return streamToEventIterator(
				new ReadableStream<ImportEvent>({
					start(controller) {
						const listener = (event: ImportEvent) => controller.enqueue(event);
						const abort = () => {
							cleanup();
							controller.close();
						};
						cleanup = () => {
							listeners.delete(listener);
							signal?.removeEventListener("abort", abort);
						};
						listeners.add(listener);
						signal?.addEventListener("abort", abort, { once: true });
					},
					cancel() {
						cleanup();
					},
				}),
			);
		},
	};
}

export function createDesktopClient(
	request: RequestApi,
	events = createJobEvents(),
	imports = createImportEvents(),
) {
	return createORPCClient<AppContractClient>({
		async call(path, input, { signal }) {
			signal?.throwIfAborted();
			if (path.length === 2 && path[0] === "imports" && path[1] === "events") {
				if (input !== undefined) throw new ORPCError("BAD_REQUEST");
				return imports.open(signal);
			}
			if (path.length === 2 && path[0] === "jobs" && path[1] === "events")
				return events.open(signal, input);
			const result = await request({ path, input });
			signal?.throwIfAborted();
			if (!result.ok)
				throw new ORPCError(result.code, {
					message: path.join(".") + " " + result.code,
				});
			return serializer.deserializeJson(result.value);
		},
	});
}
