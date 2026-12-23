import * as ark from "../../validation";

const defaultHttpTools = [
	"list_sources",
	"create_local_source",
	"search_media",
	"get_media_details",
	"find_tags",
	"edit_media_tags",
];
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
const toolNames = ark.array(ark.string().min(1));
/** Partial replacement of the enabled HTTP and web tool name lists. */
export const mcpConfigUpdateSchema = ark
	.object({ http: toolNames, web: toolNames })
	.partial();
/** Enabled tool names per transport, with defaults applied to omitted lists. */
export const mcpConfigSchema = ark.object({
	http: toolNames.default(defaultHttpTools),
	web: toolNames.default(defaultWebTools),
});
export type McpConfig = ark.Output<typeof mcpConfigSchema>;
export const mcpToolInfoSchema = ark.object({
	name: ark.string(),
	title: ark.string(),
	group: ark.string(),
	webOnly: ark.boolean(),
});
export type McpToolInfo = ark.Output<typeof mcpToolInfoSchema>;
/** Web-exposed tool metadata, including its input schema and read-only annotation. */
export const webToolInfoSchema = mcpToolInfoSchema.extend({
	description: ark.string(),
	inputSchema: ark.record(ark.string(), ark.unknown()),
	readOnly: ark.boolean(),
});
export type WebToolInfo = ark.Output<typeof webToolInfoSchema>;
