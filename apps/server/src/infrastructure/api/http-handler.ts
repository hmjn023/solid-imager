import { createHash } from "node:crypto";
import {
	invalidateLibraryReads,
	sourceMediaCountsCache,
} from "../services/library-read-cache";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { ORPCError } from "@orpc/server";
import {
	ResponseHeadersHandlerPlugin,
	type ResponseHeadersHandlerPluginContext,
} from "@orpc/server/plugins";
import { FastOpenAPISerializer } from "./fast-openapi-serializer";
import { schemaConverter } from "./schema-converter";
import { LazySmartCoercionHandlerPlugin } from "./smart-coercion-plugin";
import { API_PREFIX } from "@solid-imager/core/http";
import { handleMcpRequest } from "../mcp/http-handler";
import { appRouter } from "./app-router";
import { API_ERROR_STATUS } from "./http-errors";
import { API_PUBLIC_ORIGIN } from "./public-origin";

interface ApiContext extends ResponseHeadersHandlerPluginContext {
	initialize: () => void;
	allowWrite: boolean;
	headers: Headers;
	mediaOrigin: string;
	pixivAuthorization?: string;
}

function canSendWriteRequest(request: Request, requestOrigin: string): boolean {
	const origin = request.headers.get("origin");
	const site = request.headers.get("sec-fetch-site");
	// A Chrome extension with host permission can already send requests to this server.
	if (origin && /^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return true;
	if (site === "cross-site" || site === "same-site") return false;
	return (
		site === "same-origin" ||
		origin === null ||
		origin === API_PUBLIC_ORIGIN ||
		origin === requestOrigin
	);
}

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
const REVALIDATABLE_READS =
	/^\/(?:sources(?:\/[^/]+)?|tags|ips|characters|projects|sources\/[^/]+\/media\/[^/]+\/details)$/;

const handler = new OpenAPIHandler<ApiContext>(appRouter, {
	serializer: new FastOpenAPISerializer(),
	errorStatuses: API_ERROR_STATUS,
	toFetchResponse: {
		eventStream: {
			// Bun closes an idle request after 10 seconds, before oRPC's default ping.
			keepAlive: { interval: 5_000 },
		},
	},
	plugins: [
		new ResponseHeadersHandlerPlugin(),
		new LazySmartCoercionHandlerPlugin({
			converters: [schemaConverter],
		}),
	],
	interceptors: [
		(options) => {
			const { context, path, request } = options;
			if (
				request.method !== "GET" &&
				request.method !== "HEAD" &&
				!context.allowWrite
			) {
				throw new ORPCError("FORBIDDEN", {
					message: "Cross-origin request denied",
				});
			}
			if (path[0] !== "health") context.initialize();
			const result = options.next();
			if (
				request.method !== "GET" &&
				request.method !== "HEAD" &&
				LIBRARY_WRITE_ROUTERS.has(path[0]) &&
				!READ_ONLY_PROCEDURES.has(path[1])
			) {
				return Promise.resolve(result).then((output) => {
					invalidateLibraryReads();
					if (path[0] === "sources") sourceMediaCountsCache.clear();
					return output;
				});
			}
			return result;
		},
	],
});

async function revalidateJson(request: Request, response: Response) {
	const body = await response.arrayBuffer();
	const etag =
		'W/"' +
		createHash("sha256").update(new Uint8Array(body)).digest("base64url") +
		'"';
	const headers = new Headers(response.headers);
	headers.set("Cache-Control", "private, no-cache");
	headers.set("ETag", etag);
	const condition = request.headers.get("If-None-Match");
	if (
		condition?.trim() === "*" ||
		condition
			?.split(",")
			.some((value) => value.trim().replace(/^W\//, "") === etag.slice(2))
	) {
		headers.delete("Content-Length");
		return new Response(null, { status: 304, headers });
	}
	return new Response(body, { status: response.status, headers });
}

export async function handleApiRequest(
	request: Request,
	initialize: () => void,
): Promise<Response> {
	const parsedUrl = new URL(request.url);
	const pathname = parsedUrl.pathname;
	if (pathname === `${API_PREFIX}/mcp` || pathname === `${API_PREFIX}/mcp/`) {
		return handleMcpRequest(request, initialize);
	}
	const { response } = await handler.handle(request, {
		prefix: API_PREFIX,
		context: {
			initialize,
			allowWrite: canSendWriteRequest(request, parsedUrl.origin),
			headers: request.headers,
			mediaOrigin: API_PUBLIC_ORIGIN ?? parsedUrl.origin,
			pixivAuthorization: request.headers.get("authorization") ?? undefined,
		},
	});
	if (!response) return new Response("Not Found", { status: 404 });
	if (
		request.method === "GET" &&
		response.status === 200 &&
		!response.headers.has("cache-control") &&
		response.headers.get("content-type")?.startsWith("application/json") &&
		REVALIDATABLE_READS.test(pathname.slice(API_PREFIX.length))
	) {
		return revalidateJson(request, response);
	}
	if (!response.headers.has("cache-control")) {
		response.headers.set("cache-control", "no-store");
	}
	if (request.method !== "HEAD") return response;
	await response.body?.cancel();
	return new Response(null, {
		status: response.status,
		headers: response.headers,
	});
}
