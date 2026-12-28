import { mediaViewTransition } from "@solid-imager/ui/media-transition";
import { isTransientApiError } from "@solid-imager/client";
import { createAppQueryClientConfig } from "@solid-imager/ui/query";
import { RouteErrorScreen } from "@solid-imager/ui/router-status";
import { NotFoundScreen } from "@solid-imager/ui/screens/not-found";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createRouter as createTanStackRouter } from "@tanstack/solid-router";
import { createServerOnlyFn } from "@tanstack/solid-start";
import { setResponseHeader } from "@tanstack/solid-start/server";
import { isServer } from "@solidjs/web";
import type { ParentProps } from "solid-js";
import { routeTree } from "#route-tree";
import type { logger as LoggerInstance } from "@solid-imager/backend/logger";

import { desktopBuild, prepareDesktopDocument } from "./infrastructure/desktop";

if (desktopBuild && !isServer) await prepareDesktopDocument();

// Allow Start's per-request hydration scripts while keeping the WebView's
// executable content local. Image and media origins match the viewer policies.
const desktopSsr = createServerOnlyFn(() => {
	const nonce = crypto.randomUUID().replaceAll("-", "");
	setResponseHeader("Referrer-Policy", "same-origin");
	setResponseHeader(
		"Content-Security-Policy",
		[
			"default-src 'none'",
			`script-src 'self' 'nonce-${nonce}'`,
			"style-src 'self' 'unsafe-inline'",
			"img-src 'self' blob: data: https://donmai.us https://*.donmai.us https://pbs.twimg.com https://downloads.fanbox.cc",
			"media-src 'self' blob: https://donmai.us https://*.donmai.us",
			"font-src 'self' data:",
			"connect-src 'self' https:",
			"worker-src 'self' blob:",
			"base-uri 'none'",
			"frame-ancestors 'none'",
			"form-action 'none'",
		].join("; "),
	);
	return { nonce };
});

function createAppQueryClient(): QueryClient {
	const config = createAppQueryClientConfig(isTransientApiError);
	if (isServer) {
		// The request owns this cache. Avoid retaining it in garbage collection timers.
		config.defaultOptions = {
			...config.defaultOptions,
			queries: {
				...config.defaultOptions?.queries,
				gcTime: Infinity,
				retry: false,
			},
		};
	}
	return new QueryClient(config);
}

let serverLogger: typeof LoggerInstance | null = null;

const initializeServer = createServerOnlyFn(() => {
	// TanStack Start expects getRouter to synchronously return a router. Keep
	// initialization asynchronous so server-only dependencies remain outside the
	// client module graph; route handlers still initialize their own services.
	void import("@solid-imager/backend/logger")
		.then(async ({ logger }) => {
			serverLogger = logger;
			if (process.env.NODE_ENV !== "development") {
				const { initServices } = await import("./infrastructure/bootstrap");
				initServices();
			}
		})
		.catch((error: unknown) => {
			if (serverLogger) {
				serverLogger.error(
					{ err: error },
					"[Router] Failed to initialize services",
				);
			}
		});
});
if (isServer) initializeServer();

let clientQueryClient: QueryClient | undefined;

export function getRouter() {
	try {
		if (!isServer && !clientQueryClient) {
			clientQueryClient = createAppQueryClient();
		}

		const queryClient =
			isServer || !clientQueryClient
				? createAppQueryClient()
				: clientQueryClient;

		// Keep the current screen visible during navigation. The app shell
		// indicates route loading and each screen owns its data placeholders.
		return createTanStackRouter({
			ssr: isServer && desktopBuild ? desktopSsr() : undefined,
			routeTree,
			context: { queryClient },
			scrollRestoration: true,
			defaultViewTransition: mediaViewTransition(),
			// Loader-heavy routes opt into intent preloading individually. Keeping the
			// global default disabled avoids stale matches from aborted preloads.
			defaultPreload: false,
			defaultPreloadStaleTime: 30_000,
			defaultErrorComponent: RouteErrorScreen,
			defaultNotFoundComponent: NotFoundScreen,
			Wrap: (props: ParentProps) => (
				<QueryClientProvider client={queryClient}>
					{props.children}
				</QueryClientProvider>
			),
		});
	} catch (error) {
		if (isServer && serverLogger) {
			serverLogger.error({ err: error }, "[Router] Error creating router");
		} else if (!isServer) {
			console.error("[Router] Error creating router:", error);
		}
		throw error;
	}
}

declare module "@tanstack/solid-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
