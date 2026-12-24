import "../../ark.config";
import { type } from "arktype";
import { isSafeRecord } from "../shared/primitives";

const defaultHttpTools = [
	"list_sources",
	"create_local_source",
	"search_media",
	"get_media_details",
	"find_tags",
	"edit_media_tags",
] as const;
export const viewToolTitles = {
	get_current_view: "現在の画面を確認",
	open_media: "画像の詳細を表示",
	select_search_source: "Select a search source",
};
const defaultWebTools = [
	...defaultHttpTools.filter((name) => name !== "get_media_details"),
	"get_current_view",
	"open_media",
];
const toolNames = type("string >= 1").array();
/** Partial replacement of the enabled HTTP and web tool name lists. */
export const mcpConfigUpdateSchema = type({
	"http?": toolNames,
	"web?": toolNames,
});
/** Enabled tool names per transport, with defaults applied to omitted lists. */
export const mcpConfigSchema = type({
	http: toolNames.default(() => [...defaultHttpTools]),
	web: toolNames.default(() => [...defaultWebTools]),
});
export type McpConfig = typeof mcpConfigSchema.infer;
export const mcpToolInfoSchema = type({
	name: "string",
	title: "string",
	group: "string",
	webOnly: "boolean",
});
export type McpToolInfo = typeof mcpToolInfoSchema.infer;
const webToolInputSchema = type({
	"+": "ignore",
	"[string]": "unknown",
}).narrow(isSafeRecord);
/** Web-exposed tool metadata, including its input schema and read-only annotation. */
export const webToolInfoSchema = mcpToolInfoSchema.merge({
	description: "string",
	inputSchema: webToolInputSchema,
	readOnly: "boolean",
});
export type WebToolInfo = typeof webToolInfoSchema.infer;
