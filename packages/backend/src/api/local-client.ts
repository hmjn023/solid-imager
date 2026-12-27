import { getOpenAPIMeta } from "@orpc/openapi";
import { createRouterClient } from "@orpc/server";
import { appRouter } from "./app-router";
import { afterLibraryCall } from "./library-writes";

/** Trusted Bun callers only. Do not expose the router as a generic WebView bridge. */
export function createLocalClient(
	run: <T>(request: (signal: AbortSignal) => Promise<T>) => Promise<T>,
	mediaOrigin: string,
	getHeaders?: () => Headers,
) {
	return createRouterClient(appRouter, {
		context: () => {
			const headers = new Headers(getHeaders?.());
			return {
				headers,
				mediaOrigin,
				pixivAuthorization: headers.get("authorization") ?? undefined,
			};
		},
		interceptors: [
			(options) =>
				run(async (shutdown) => {
					const { path, procedure, signal } = options;
					const output = await options.next({
						...options,
						signal: signal ? AbortSignal.any([signal, shutdown]) : shutdown,
					});
					afterLibraryCall(path, getOpenAPIMeta(procedure)?.method ?? "POST");
					return output;
				}),
		],
	});
}
