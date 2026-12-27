import {
	createORPCClient,
	ORPCError,
	RPCJsonSerializer,
	type RPCJsonSerialization,
} from "@orpc/client";
import { createJobEvents } from "./job-events";
import type { AppContractClient } from "@solid-imager/core/contract";

export type DesktopClient = Pick<AppContractClient, "health"> & {
	ai: Pick<
		AppContractClient["ai"],
		| "ccipVectorStatus"
		| "startCcipExtraction"
		| "startEmbeddingExtraction"
		| "listRegions"
		| "scanBatchTaggingTargets"
		| "startBatchTagging"
		| "scanBatchCcipTargets"
		| "startBatchCcipExtraction"
		| "scanBatchEmbeddingTargets"
		| "startBatchEmbeddingExtraction"
	>;
	media: Pick<
		AppContractClient["media"],
		| "search"
		| "searchSimilar"
		| "searchSemantic"
		| "getDetails"
		| "getRelated"
		| "recordView"
	>;
	tags: Pick<AppContractClient["tags"], "list">;
	authors: Pick<AppContractClient["authors"], "list">;
	presets: Pick<AppContractClient["presets"], "list">;
	searchSnapshots: Pick<
		AppContractClient["searchSnapshots"],
		"capture" | "get"
	>;
	ips: Pick<AppContractClient["ips"], "list">;
	characters: Pick<AppContractClient["characters"], "list">;
	thumbnails: Pick<AppContractClient["thumbnails"], "generate">;
	jobs: Pick<
		AppContractClient["jobs"],
		| "activeBatches"
		| "badge"
		| "types"
		| "list"
		| "get"
		| "targets"
		| "processing"
		| "processingSummary"
		| "retryProcessing"
		| "retry"
		| "cancel"
		| "delete"
	>;
	sources: Pick<
		AppContractClient["sources"],
		"list" | "sync" | "update" | "delete"
	>;
	projects: Pick<
		AppContractClient["projects"],
		"list" | "create" | "get" | "listForMedia"
	>;
};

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
