import "../../ark.config";
import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import { type } from "arktype";
import {
	duplicateGenerationPreset,
	generationPresetData,
	generationPresetFilter,
	generationPresetSchema,
} from "../generation-presets/schemas";
import { uuidSchema } from "../shared/primitives";

const idInput = type({ id: uuidSchema });
const tags = ["Generation presets"];
const path = "/generation-presets";
const item = "/generation-presets/{id}";
export const generationPresetsContract = {
	list: oc
		.meta(
			openapi({
				method: "GET",
				path,
				tags,
				summary: "生成プリセットを種別・名前・キャラクターで検索",
			}),
		)
		.input(generationPresetFilter)
		.output(generationPresetSchema.array()),
	get: oc
		.meta(
			openapi({
				method: "GET",
				path: item,
				tags,
				summary: "生成プリセットの詳細と参照切れを取得",
			}),
		)
		.input(idInput)
		.output(generationPresetSchema),
	create: oc
		.meta(
			openapi({ method: "POST", path, tags, summary: "生成プリセットを作成" }),
		)
		.input(generationPresetData)
		.output(generationPresetSchema),
	update: oc
		.meta(
			openapi({
				method: "PUT",
				path: item,
				tags,
				summary: "生成プリセットの設定全体を更新",
			}),
		)
		.input(type({ id: uuidSchema, data: generationPresetData }))
		.output(generationPresetSchema),
	duplicate: oc
		.meta(
			openapi({
				method: "POST",
				path: "/generation-presets/{id}/duplicate",
				tags,
				summary: "生成プリセットを指定した名前で複製",
			}),
		)
		.input(duplicateGenerationPreset)
		.output(generationPresetSchema),
	delete: oc
		.meta(
			openapi({
				method: "DELETE",
				path: item,
				tags,
				summary: "元画像を残して生成プリセットを削除",
			}),
		)
		.input(idInput)
		.output(type({ success: "boolean" })),
};
