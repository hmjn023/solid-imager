import { randomUUID } from "node:crypto";
import { API_PREFIX } from "@solid-imager/core/http";
import { serve } from "srvx/node";

const TOKEN_HEADER = "x-solid-imager-dev-api-token";
const ORIGIN_HEADER = "x-solid-imager-dev-api-origin";

export async function startDevSsrApi(
	handle: (request: Request) => Promise<Response>,
) {
	const token = randomUUID();
	const server = serve({
		hostname: "127.0.0.1",
		port: 0,
		silent: true,
		gracefulShutdown: false,
		fetch(request) {
			if (request.headers.get(TOKEN_HEADER) !== token)
				return new Response(null, { status: 403 });
			const url = new URL(request.url);
			if (
				url.pathname !== API_PREFIX &&
				!url.pathname.startsWith(`${API_PREFIX}/`)
			)
				return new Response(null, { status: 404 });
			const origin = URL.parse(request.headers.get(ORIGIN_HEADER) ?? "");
			if (!origin || !["http:", "https:"].includes(origin.protocol))
				return new Response(null, { status: 400 });
			// Resolve media URLs and origin checks as if the browser called /api.
			const forwarded = new Request(
				new URL(url.pathname + url.search, origin.origin),
				request,
			);
			forwarded.headers.delete(TOKEN_HEADER);
			forwarded.headers.delete(ORIGIN_HEADER);
			return handle(forwarded);
		},
	});
	await server.ready();
	if (!server.url) {
		await server.close();
		throw new Error("Could not determine the local dev SSR API address");
	}
	// Nitro's SSR child inherits this local endpoint when Vite starts it.
	process.env.SOLID_IMAGER_DEV_API_ORIGIN = server.url;
	process.env.SOLID_IMAGER_DEV_API_TOKEN = token;
	server.node?.server?.unref();
	return server;
}

export function fetchDevSsrApi(input: string, init?: RequestInit) {
	const endpoint = process.env.SOLID_IMAGER_DEV_API_ORIGIN;
	const token = process.env.SOLID_IMAGER_DEV_API_TOKEN;
	if (!endpoint || !token)
		throw new Error("The local dev SSR API is unavailable");
	const url = new URL(input);
	const destination = new URL(endpoint);
	destination.pathname = url.pathname;
	destination.search = url.search;
	const request = new Request(destination, init);
	request.headers.set(TOKEN_HEADER, token);
	request.headers.set(ORIGIN_HEADER, url.origin);
	return fetch(request, { redirect: "error" });
}
