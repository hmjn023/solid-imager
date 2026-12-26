import "@solid-imager/core/ark-config";
import { type } from "arktype";
import { logger } from "~/infrastructure/logger";

export async function serveViewerImage(
	url: string,
	signal: AbortSignal | undefined,
	urlSchema: (value: unknown) => string | InstanceType<typeof type.errors>,
	headers: Record<string, string>,
	fetchImage: typeof fetch = fetch,
) {
	const parsed = urlSchema(url);
	if (parsed instanceof type.errors) return new Response(null, { status: 400 });
	const upstreamHost = new URL(parsed).hostname;
	const timeout = AbortSignal.timeout(30_000);
	try {
		const response = await fetchImage(parsed, {
			redirect: "error",
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
			headers,
		});
		const type = response.headers
			.get("content-type")
			?.split(";")[0]
			?.toLowerCase();
		if (
			!response.ok ||
			!type ||
			!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(type)
		) {
			await response.body?.cancel();
			if (response.status !== 404 && !signal?.aborted) {
				logger.warn(
					{
						upstreamHost,
						upstreamStatus: response.status,
						contentType: type,
					},
					"Viewer image upstream rejected or returned an unsupported response",
				);
			}
			return new Response(null, {
				status: response.status === 404 ? 404 : 502,
			});
		}
		return new Response(response.body, {
			headers: {
				"Content-Type": type,
				"Cache-Control": "private, max-age=1800",
				"X-Content-Type-Options": "nosniff",
			},
		});
	} catch (error) {
		if (!signal?.aborted) {
			logger.warn(
				{
					upstreamHost,
					errorName: error instanceof Error ? error.name : undefined,
					errorCode:
						error instanceof Error &&
						"code" in error &&
						typeof error.code === "string"
							? error.code
							: undefined,
					timedOut: timeout.aborted,
				},
				"Viewer image could not be fetched from upstream",
			);
		}
		return new Response(null, { status: 502 });
	}
}
