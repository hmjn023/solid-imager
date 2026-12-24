import "@solid-imager/core/ark-config";
import {
	viewerRequestChoicesSchema,
	viewerRequestTagsSchema,
} from "@solid-imager/core/external-viewer";
import { type } from "arktype";
import type { Accessor } from "solid-js";
import { createViewerRecentHistory } from "./viewer-recent-history";

const searchSchema = type({
	tags: viewerRequestTagsSchema.to("string >= 1"),
	literalPixivTag: "boolean",
	choices: viewerRequestChoicesSchema,
});
export type ViewerSearchHistoryEntry = typeof searchSchema.infer;

export function viewerSearchHistoryKey(entry: ViewerSearchHistoryEntry) {
	return JSON.stringify([
		entry.tags,
		entry.literalPixivTag,
		Object.keys(entry.choices)
			.sort()
			.map((tag) => [tag, entry.choices[tag]]),
	]);
}

export function createPixivSearchHistory(scope: Accessor<string | undefined>) {
	return createViewerRecentHistory(
		"solid-imager:pixiv-search-history:v1:",
		scope,
		searchSchema,
		viewerSearchHistoryKey,
		50,
	);
}
