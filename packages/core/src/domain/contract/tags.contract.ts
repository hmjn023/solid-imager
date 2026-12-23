import { OutputSchema } from "./output-schema";
import { tagOutput, tagListOutput } from "./entity-output";
import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import * as ark from "../../validation";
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
		.input(ark.object({ name: ark.string().trim().min(1).max(200) }))
		.output(tagDictionaryDetailSchema.nullable()),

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
		.output(ark.object({ jobId: ark.uuid().nullable() })),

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
		.output(ark.object({ success: ark.literal(true) })),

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
		.output(new OutputSchema(ark.array(tagResponseSchema), tagListOutput)),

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
		.input(ark.object({ id: ark.uuid() }))
		.output(new OutputSchema(tagResponseSchema, tagOutput)),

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
		.output(new OutputSchema(tagResponseSchema, tagOutput)),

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
			ark.object({
				id: ark.uuid(),
				data: updateTagSchema,
			}),
		)
		.output(new OutputSchema(tagResponseSchema, tagOutput)),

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
		.input(ark.object({ id: ark.uuid() }))
		.output(ark.object({ success: ark.boolean() })),
};
