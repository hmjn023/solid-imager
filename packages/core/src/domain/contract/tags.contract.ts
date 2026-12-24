import "../../ark.config";
import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import { type } from "arktype";
import { uuidSchema } from "../shared/primitives";
import {
	tagDictionaryDetailSchema,
	tagDictionaryLegacyResultSchema,
	tagDictionaryLegacySearchSchema,
	tagDictionaryMigrationSchema,
	tagDictionarySearchResultSchema,
	tagDictionarySearchSchema,
	tagDictionaryStatusSchema,
} from "../tags/dictionary";
import {
	newTagSchema,
	tagResponseSchema,
	updateTagSchema,
} from "../tags/schemas";

export const tagsContract = {
	dictionarySearch: oc
		.meta(
			openapi({
				method: "GET",
				path: "/tags/dictionary/search",
				tags: ["Tags"],
				summary: "Danbooruタグ辞書の検索",
			}),
		)
		.input(tagDictionarySearchSchema)
		.output(tagDictionarySearchResultSchema),

	dictionaryDetail: oc
		.meta(
			openapi({
				method: "GET",
				path: "/tags/dictionary/detail",
				tags: ["Tags"],
				summary: "Danbooruタグ辞書の詳細",
			}),
		)
		.input(type({ name: type("string.trim").to("1 <= string <= 200") }))
		.output(tagDictionaryDetailSchema.or("null")),

	dictionaryStatus: oc
		.meta(
			openapi({
				method: "GET",
				path: "/tags/dictionary/status",
				tags: ["Tags"],
				summary: "タグ辞書の取り込み状況",
			}),
		)
		.output(tagDictionaryStatusSchema),

	dictionaryRefresh: oc
		.meta(
			openapi({
				method: "POST",
				path: "/tags/dictionary/refresh",
				tags: ["Tags"],
				summary: "タグ辞書の更新を予約",
			}),
		)
		.output(type({ jobId: uuidSchema.or("null") })),

	dictionaryLegacy: oc
		.meta(
			openapi({
				method: "GET",
				path: "/tags/dictionary/legacy",
				tags: ["Tags"],
				summary: "タグ辞書への移行候補を取得",
			}),
		)
		.input(tagDictionaryLegacySearchSchema)
		.output(tagDictionaryLegacyResultSchema),

	dictionaryMigrate: oc
		.meta(
			openapi({
				method: "POST",
				path: "/tags/dictionary/migrate",
				tags: ["Tags"],
				summary: "旧タグを辞書の正式名に統合",
			}),
		)
		.input(tagDictionaryMigrationSchema)
		.output(type({ success: "true" })),

	list: oc
		.meta(
			openapi({
				method: "GET",
				path: "/tags",
				tags: ["Tags"],
				summary: "タグ一覧取得",
				description: "登録済みのタグを一覧で取得します。",
			}),
		)
		.output(tagResponseSchema.array()),

	get: oc
		.meta(
			openapi({
				method: "GET",
				path: "/tags/{id}",
				tags: ["Tags"],
				summary: "タグ取得",
				description: "UUIDで指定したタグの情報を取得します。",
			}),
		)
		.input(type({ id: uuidSchema }))
		.output(tagResponseSchema),

	create: oc
		.meta(
			openapi({
				method: "POST",
				path: "/tags",
				tags: ["Tags"],
				summary: "タグ作成",
				description: "新しいタグを登録します。",
			}),
		)
		.input(newTagSchema)
		.output(tagResponseSchema),

	update: oc
		.meta(
			openapi({
				method: "PATCH",
				path: "/tags/{id}",
				tags: ["Tags"],
				summary: "タグ更新",
				description: "UUIDで指定したタグの情報を更新します。",
			}),
		)
		.input(
			type({
				id: uuidSchema,
				data: updateTagSchema,
			}),
		)
		.output(tagResponseSchema),

	delete: oc
		.meta(
			openapi({
				method: "DELETE",
				path: "/tags/{id}",
				tags: ["Tags"],
				summary: "タグ削除",
				description: "UUIDで指定したタグを削除します。",
			}),
		)
		.input(type({ id: uuidSchema }))
		.output(type({ success: "boolean" })),
};
