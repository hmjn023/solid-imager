import { isTransientApiError } from "@solid-imager/client";
import { createAppQueryClientConfig } from "@solid-imager/ui/query";
import { QueryClient } from "@tanstack/solid-query";

/** Shared by the router, route loaders and the active server’s screens. */
export const queryClient = new QueryClient(
	createAppQueryClientConfig(isTransientApiError),
);
