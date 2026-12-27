import {
	createORPCClient,
	ORPCError,
	RPCJsonSerializer,
	type RPCJsonSerialization,
} from "@orpc/client";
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

export function createDesktopClient(
	request: RequestApi,
	events = createJobEvents(),
) {
	return createORPCClient<AppContractClient>({
		async call(path, input, { signal }) {
			signal?.throwIfAborted();
			if (path.length === 2 && path[0] === "jobs" && path[1] === "events")
				return events.open(signal, input);
			const result = await request({ path, input });
			signal?.throwIfAborted();
			if (!result.ok) throw new ORPCError(result.code);
			return serializer.deserializeJson(result.value);
		},
	});
}
