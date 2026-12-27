import { ORPCError } from "@orpc/client";
import type { AppContractClient } from "@solid-imager/core/contract";
import { mediaContentPath, mediaThumbnailPath } from "@solid-imager/core/http";
import { uuidSchema } from "@solid-imager/core/primitives";

type MediaReader = Pick<
	AppContractClient["media"],
	"getContent" | "getThumbnail"
>;

export function createMediaHandler(
	media: MediaReader,
	token: string,
	transfer?: (req: Request, prefix: `/${string}`) => Promise<Response>,
	forward?: (request: Request, path: string) => Promise<Response>,
) {
	return async (request: Request) => {
		const url = new URL(request.url);
		const origin = request.headers.get("origin");
		if (origin && origin !== "views://mainview")
			return new Response(null, { status: 403 });
		const [, key, , , sourceId, , mediaId] = url.pathname.split("/");
		if (key !== token) return new Response(null, { status: 404 });
		const prefix = `/${token}/api` as const;
		const cors = new Headers({
			"access-control-allow-methods":
				"GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
			"access-control-allow-headers":
				"Content-Type, Authorization, Range, If-Range, Last-Event-ID",
			"access-control-expose-headers":
				"Content-Disposition, Content-Range, Accept-Ranges",
			"x-content-type-options": "nosniff",
			"content-security-policy": "default-src 'none'; sandbox",
			"referrer-policy": "no-referrer",
			"cache-control": "no-store",
		});
		if (origin) cors.set("access-control-allow-origin", origin);
		if (request.method === "OPTIONS")
			return new Response(null, { status: 204, headers: cors });
		const remotePrefix = "/" + token + "/remote/";
		if (forward && url.pathname.startsWith(remotePrefix)) {
			const response = await forward(
				request,
				url.pathname.slice(remotePrefix.length),
			);
			for (const [name, value] of cors) {
				if (name === "cache-control" && response.headers.has(name)) continue;
				response.headers.set(name, value);
			}
			return response;
		}
		if (
			transfer &&
			url.pathname.startsWith(prefix + "/") &&
			!url.pathname.startsWith(prefix + "/sources/" + sourceId + "/media/")
		) {
			const response = await transfer(request, prefix);
			for (const [key, value] of cors) response.headers.set(key, value);
			return response;
		}
		if (request.method !== "GET") return new Response(null, { status: 403 });
		if (!uuidSchema.allows(sourceId) || !uuidSchema.allows(mediaId))
			return new Response(null, { status: 404 });
		const path = url.pathname.slice(key.length + 1);
		const size = url.searchParams.get("size") ?? "512";
		if (size !== "256" && size !== "512")
			return new Response(null, { status: 400 });
		const params = { sourceId, mediaId };
		const range = request.headers.get("range");
		const headersIn = range
			? {
					headers: {
						range,
						"if-range": request.headers.get("if-range") ?? undefined,
					},
				}
			: {};
		try {
			const result =
				path === mediaContentPath(sourceId, mediaId)
					? await media.getContent(
							{ params, ...headersIn },
							{ signal: request.signal },
						)
					: path === mediaThumbnailPath(sourceId, mediaId)
						? await media.getThumbnail(
								{
									...params,
									size: size === "256" ? 256 : 512,
									t: url.searchParams.get("t") ?? undefined,
								},
								{ signal: request.signal },
							)
						: undefined;
			if (!result) return new Response(null, { status: 404 });
			const headers = new Headers(result.headers);
			for (const [name, value] of cors) headers.set(name, value);

			if (!("body" in result))
				return new Response(null, { status: result.status, headers });
			if (!/^(image|video|audio)\//i.test(headers.get("content-type") ?? "")) {
				await result.body.cancel();
				return new Response(null, { status: 415 });
			}
			return new Response(result.body, { headers, status: result.status });
		} catch (error) {
			return new Response(null, {
				headers: cors,
				status:
					error instanceof ORPCError && error.code === "RANGE_NOT_SATISFIABLE"
						? 416
						: error instanceof ORPCError && error.code === "NOT_FOUND"
							? 404
							: 500,
			});
		}
	};
}

export function startMediaServer(
	media: MediaReader,
	transfer: NonNullable<Parameters<typeof createMediaHandler>[2]>,
	forward: NonNullable<Parameters<typeof createMediaHandler>[3]>,
) {
	const token = crypto.randomUUID();
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		development: false,
		maxRequestBodySize: 1024 * 1024 * 1024,
		idleTimeout: 120,
		fetch: createMediaHandler(media, token, transfer, forward),
	});
	return {
		base: new URL(token, server.url).href,
		close: () => server.stop(true),
	};
}
