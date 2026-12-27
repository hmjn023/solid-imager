import { ORPCError } from "@orpc/client";
import type { AppContractClient } from "@solid-imager/core/contract";
import { mediaContentPath, mediaThumbnailPath } from "@solid-imager/core/http";
import { uuidSchema } from "@solid-imager/core/primitives";

type MediaReader = Pick<
	AppContractClient["media"],
	"getContent" | "getThumbnail"
>;

export function createMediaHandler(media: MediaReader, token: string) {
	return async (request: Request) => {
		const url = new URL(request.url);
		const origin = request.headers.get("origin");
		if (request.method !== "GET" || (origin && origin !== "views://mainview"))
			return new Response(null, { status: 403 });
		const [, key, , , sourceId, , mediaId] = url.pathname.split("/");
		if (
			key !== token ||
			!uuidSchema.allows(sourceId) ||
			!uuidSchema.allows(mediaId)
		)
			return new Response(null, { status: 404 });
		const path = url.pathname.slice(key.length + 1);
		const size = url.searchParams.get("size") ?? "512";
		if (size !== "256" && size !== "512")
			return new Response(null, { status: 400 });
		const params = { sourceId, mediaId };
		try {
			const result =
				path === mediaContentPath(sourceId, mediaId)
					? await media.getContent({ params }, { signal: request.signal })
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
			if (origin) headers.set("access-control-allow-origin", origin);
			headers.set("x-content-type-options", "nosniff");
			headers.set("content-security-policy", "default-src 'none'; sandbox");
			if (!("body" in result))
				return new Response(null, { status: result.status, headers });
			if (!headers.get("content-type")?.startsWith("image/")) {
				await result.body.cancel();
				return new Response(null, { status: 415 });
			}
			return new Response(result.body, { headers, status: result.status });
		} catch (error) {
			return new Response(null, {
				status:
					error instanceof ORPCError && error.code === "NOT_FOUND" ? 404 : 500,
			});
		}
	};
}

export function startMediaServer(media: MediaReader) {
	const token = crypto.randomUUID();
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		development: false,
		fetch: createMediaHandler(media, token),
	});
	return {
		base: new URL(token, server.url).href,
		close: () => server.stop(true),
	};
}
