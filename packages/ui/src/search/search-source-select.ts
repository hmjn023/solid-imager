import type { SafeMediaSource } from "@solid-imager/core/sources";
import { createSelectController } from "@ui-sdk/solid/select";
export type SearchSourceOption = Pick<SafeMediaSource, "id" | "name">;

export function createSearchSourceSelectController() {
	return createSelectController<SearchSourceOption>();
}

export type SearchSourceSelectController = ReturnType<
	typeof createSearchSourceSelectController
>;
