import { createRouterClient } from "@orpc/server";
import { createClient } from "@solid-imager/client";
import { appContract } from "@solid-imager/core/contract";
import { createIsomorphicFn } from "@tanstack/solid-start";
import {
	getRequest,
	getRequestHeaders,
	getRequestUrl,
} from "@tanstack/solid-start/server";
import { appRouter } from "@solid-imager/backend/api/app-router";
import { resolvePublicOrigin } from "~/infrastructure/api/public-origin";

const getORPCClient = createIsomorphicFn()
	.server(() => {
		if (process.env.NODE_ENV === "development") {
			return createClient(appContract, {
				url: () => getRequestUrl().origin,
				fetch: async (url, init) => {
					const { fetchDevSsrApi } = await import("../api/dev-ssr-transport");
					const headers = new Headers(init?.headers);
					const authorization = getRequestHeaders().get("authorization");
					if (authorization) headers.set("Authorization", authorization);
					return fetchDevSsrApi(url, { ...init, headers });
				},
			});
		}
		return createRouterClient(appRouter, {
			context: async () => {
				const { initServices } = await import("~/infrastructure/bootstrap");
				initServices();
				const headers = getRequestHeaders();
				return {
					headers,
					mediaOrigin: resolvePublicOrigin(getRequest()),
					pixivAuthorization: headers.get("authorization") ?? undefined,
				};
			},
		});
	})
	.client(() => {
		return createClient(appContract, { url: window.location.origin });
	});

export const client = getORPCClient();
export const orpc = client;

export const getApiOrigin = createIsomorphicFn()
	.server(() => getRequestUrl().origin)
	.client(() => window.location.origin);
