import {
	invalidateLibraryReads,
	sourceMediaCountsCache,
} from "../services/library-read-cache";

const LIBRARY_WRITE_ROUTERS = new Set([
	"media",
	"tags",
	"sources",
	"ips",
	"characters",
]);
const READ_ONLY_PROCEDURES = new Set([
	"statistics",
	"search",
	"searchSimilar",
	"searchSemantic",
	"findDuplicates",
	"recordView",
]);

/** A local call and an HTTP request must invalidate the same completed writes. */
export function afterLibraryCall(path: readonly string[], method: string) {
	if (
		method === "GET" ||
		method === "HEAD" ||
		!LIBRARY_WRITE_ROUTERS.has(path[0]) ||
		READ_ONLY_PROCEDURES.has(path[1])
	)
		return;
	invalidateLibraryReads();
	if (path[0] === "sources") sourceMediaCountsCache.clear();
}
