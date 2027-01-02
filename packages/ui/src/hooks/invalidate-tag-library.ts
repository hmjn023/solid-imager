import type { QueryClient } from "@tanstack/solid-query";
import { tagsQueryKeys } from "../query-options/tags-query";
import { mediaDetailsQueryKeys } from "../query-options/media-query";
import {
	searchQueryKeys,
	sourceMediaQueryKeys,
} from "../query-options/search-query";

export function invalidateTagLibrary(client: QueryClient) {
	for (const queryKey of [
		tagsQueryKeys.all(),
		searchQueryKeys.all(),
		sourceMediaQueryKeys.all(),
		mediaDetailsQueryKeys.all(),
		["relatedMedia"],
	]) {
		void client.invalidateQueries({ queryKey });
	}
}
