import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import * as ark from "../../validation";
import { mcpToolInfoSchema, webToolInfoSchema } from "../config/mcp";
import {
	AppConfigSchema,
	AppConfigUpdateSchema,
} from "../config/config-schema";
import { CONFIG_ROUTE } from "./http-paths";

export const configContract = {
	mcpCatalog: oc
		.meta(
			openapi({
				method: "GET",
				path: "/config/mcp/catalog",
				tags: ["Configuration"],
				summary: "MCP 公開候補一覧",
			}),
		)
		.output(ark.array(mcpToolInfoSchema)),
	webTools: oc
		.meta(
			openapi({
				method: "GET",
				path: "/config/mcp/web-tools",
				tags: ["Configuration"],
				summary: "公開中の WebMCP ツール",
			}),
		)
		.output(ark.array(webToolInfoSchema)),
	callWebTool: oc
		.meta(
			openapi({
				method: "POST",
				path: "/config/mcp/web-tools/calls",
				tags: ["Configuration"],
				summary: "公開中の WebMCP データ操作を実行",
			}),
		)
		.input(
			ark.object({
				name: ark.string(),
				arguments: ark.record(ark.string(), ark.unknown()),
			}),
		)
		.output(ark.unknown()),
	get: oc
		.meta(
			openapi({
				method: "GET",
				path: CONFIG_ROUTE,
				tags: ["Configuration"],
				summary: "アプリ設定取得",
				description: "現在保存されているアプリケーション設定を取得します。",
			}),
		)
		.output(AppConfigSchema),

	update: oc
		.meta(
			openapi({
				method: "PATCH",
				path: CONFIG_ROUTE,
				tags: ["Configuration"],
				summary: "アプリ設定更新",
				description:
					"指定した項目でアプリケーション設定を更新し、更新後の設定を返します。",
			}),
		)
		.input(AppConfigUpdateSchema)
		.output(AppConfigSchema),
};
