import { expect, it, vi } from "vitest";
import { mcpConfigSchema } from "@solid-imager/core/config";
import { mediaRouter } from "@solid-imager/backend/api/routers/media-router";
import { sourcesRouter } from "@solid-imager/backend/api/routers/sources-router";
import { tagsRouter } from "@solid-imager/backend/api/routers/tags-router";

vi.mock("@solid-imager/backend/api/app-router", () => {
	throw new Error(
		"Building the tool catalog must not load the assembled app router",
	);
});

it("builds the catalog from feature procedures without loading the settings router through appRouter", async () => {
	const { toolCatalog } = await import("@solid-imager/backend/mcp/catalog");

	expect(toolCatalog.get("sources_list")?.procedure).toBe(sourcesRouter.list);
	expect(toolCatalog.get("media_search")?.procedure).toBe(mediaRouter.search);
	expect(toolCatalog.get("media_aggregate")?.procedure).toBe(
		mediaRouter.aggregate,
	);
	expect(toolCatalog.get("media_getDetails")?.procedure).toBe(
		mediaRouter.getDetails,
	);
	expect(toolCatalog.get("media_batchGetDetails")?.procedure).toBe(
		mediaRouter.batchGetDetails,
	);
	expect(toolCatalog.get("media_searchSimilar")?.procedure).toBe(
		mediaRouter.searchSimilar,
	);
	expect(toolCatalog.get("media_searchSimilar")?.info.readOnly).toBe(true);
	expect(toolCatalog.get("media_searchSemantic")?.procedure).toBe(
		mediaRouter.searchSemantic,
	);
	expect(toolCatalog.get("media_searchSemantic")?.info.readOnly).toBe(true);
	expect(toolCatalog.get("tags_list")?.procedure).toBe(tagsRouter.list);
	expect(toolCatalog.get("tags_dictionaryResolve")?.procedure).toBe(
		tagsRouter.dictionaryResolve,
	);
	expect(toolCatalog.get("media_bulkTag")?.procedure).toBe(mediaRouter.bulkTag);
	expect(
		[...toolCatalog.values()].some(({ info }) => info.group === "config"),
	).toBe(false);
	expect(toolCatalog.has("viewer_loginPixiv")).toBe(false);
	expect(toolCatalog.has("viewer_setPixivBookmark")).toBe(false);
	expect(toolCatalog.has("media_getContent")).toBe(false);
});

it("removes hand-written simplified media tool wrappers from the catalog", async () => {
	const { toolCatalog } = await import("@solid-imager/backend/mcp/catalog");

	for (const removed of [
		"list_sources",
		"create_local_source",
		"search_media",
		"get_media_details",
		"find_tags",
		"edit_media_tags",
		"search_similar_media",
		"search_semantic_media",
		"search_media_capture_snapshot",
	]) {
		expect(toolCatalog.has(removed)).toBe(false);
	}
});

it("defaults HTTP and WebMCP publication lists to valid catalog tools and ignores unknown legacy names", async () => {
	const { publishedWebTools, toolCatalog } =
		await import("@solid-imager/backend/mcp/catalog");
	const defaults = mcpConfigSchema.assert({});

	expect(defaults.http).toEqual([
		"sources_list",
		"media_search",
		"media_aggregate",
		"media_getDetails",
		"media_batchGetDetails",
		"tags_list",
		"tags_dictionaryResolve",
		"media_bulkTag",
	]);
	expect(defaults.web).toEqual([
		"sources_list",
		"media_search",
		"media_aggregate",
		"media_batchGetDetails",
		"tags_list",
		"tags_dictionaryResolve",
		"media_bulkTag",
		"get_current_view",
		"open_media",
	]);
	for (const name of defaults.http) {
		expect(toolCatalog.get(name)?.procedure).toBeDefined();
		expect(toolCatalog.get(name)?.info.webOnly).toBe(false);
	}
	for (const name of defaults.web) {
		expect(toolCatalog.has(name)).toBe(true);
	}
	expect(
		publishedWebTools([
			"list_sources",
			"search_media",
			"tags_list",
			"get_current_view",
		]).map((tool) => tool.name),
	).toEqual(["tags_list", "get_current_view"]);
});
