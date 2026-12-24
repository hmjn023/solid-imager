import "../../ark.config";
import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import { type } from "arktype";
import {
	createPresetRequestSchema,
	presetSchema,
	updatePresetRequestSchema,
} from "../presets/schemas";

export const presetsContract = {
	list: oc
		.meta(
			openapi({
				method: "GET",
				path: "/presets",
				tags: ["Presets"],
				summary: "検索プリセット一覧取得",
				description: "保存済みの検索プリセットを一覧で取得します。",
			}),
		)
		.output(presetSchema.array()),

	get: oc
		.meta(
			openapi({
				method: "GET",
				path: "/presets/{id}",
				tags: ["Presets"],
				summary: "検索プリセット取得",
				description: "数値IDで指定した検索プリセットを取得します。",
			}),
		)
		.input(type({ id: "number.integer & number.safe" }))
		.output(presetSchema),

	getByName: oc
		.meta(
			openapi({
				method: "GET",
				path: "/presets/by-name",
				tags: ["Presets"],
				summary: "名前で検索プリセット取得",
				description:
					"プリセット名に一致する検索プリセットを取得します。一致する項目がない場合はnullを返します。",
			}),
		)
		.input(type({ name: "string" }))
		.output(presetSchema.or("null")),

	create: oc
		.meta(
			openapi({
				method: "POST",
				path: "/presets",
				tags: ["Presets"],
				summary: "検索プリセット作成",
				description: "検索条件を保存する新しいプリセットを作成します。",
			}),
		)
		.input(createPresetRequestSchema)
		.output(presetSchema),

	update: oc
		.meta(
			openapi({
				method: "PATCH",
				path: "/presets/{id}",
				tags: ["Presets"],
				summary: "検索プリセット更新",
				description:
					"数値IDで指定した検索プリセットの名前や検索条件を更新します。",
			}),
		)
		.input(
			type({
				id: "number.integer & number.safe",
				data: updatePresetRequestSchema,
			}),
		)
		.output(presetSchema),

	delete: oc
		.meta(
			openapi({
				method: "DELETE",
				path: "/presets/{id}",
				tags: ["Presets"],
				summary: "検索プリセット削除",
				description: "数値IDで指定した検索プリセットを削除します。",
			}),
		)
		.input(type({ id: "number.integer & number.safe" }))
		.output(type({ success: "boolean" })),
};
