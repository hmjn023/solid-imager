import "../../ark.config";
import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { type } from "arktype";
import { newCategorySchema, updateCategorySchema } from "../categories/schemas";
import { uuidSchema } from "../shared/primitives";

export const categoriesContract = {
	list: oc.meta(
		openapi({
			method: "GET",
			path: "/categories",
			tags: ["Categories"],
			summary: "カテゴリ一覧取得",
			description: "登録済みのカテゴリを一覧で取得します。",
		}),
	),

	get: oc
		.meta(
			openapi({
				method: "GET",
				path: "/categories/{id}",
				tags: ["Categories"],
				summary: "カテゴリ取得",
				description: "UUIDで指定したカテゴリの情報を取得します。",
			}),
		)
		.input(type({ id: uuidSchema })),

	create: oc
		.meta(
			openapi({
				method: "POST",
				path: "/categories",
				tags: ["Categories"],
				summary: "カテゴリ作成",
				description: "新しいカテゴリを登録します。",
			}),
		)
		.input(newCategorySchema),

	update: oc
		.meta(
			openapi({
				method: "PATCH",
				path: "/categories/{id}",
				tags: ["Categories"],
				summary: "カテゴリ更新",
				description: "UUIDで指定したカテゴリの情報を更新します。",
			}),
		)
		.input(
			type({
				id: uuidSchema,
				data: updateCategorySchema,
			}),
		),

	delete: oc
		.meta(
			openapi({
				method: "DELETE",
				path: "/categories/{id}",
				tags: ["Categories"],
				summary: "カテゴリ削除",
				description: "UUIDで指定したカテゴリを削除します。",
			}),
		)
		.input(type({ id: uuidSchema }))
		.output(type({ success: "boolean" })),
};
