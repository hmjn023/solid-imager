import "../../ark.config";
import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import { type } from "arktype";
import { omitFromMcp } from "./publication";
import { uuidSchema } from "../shared/primitives";
import {
	TAG_DICTIONARY_RESOLVE_MAX_BATCH,
	tagDictionaryDetailSchema,
	tagDictionaryLegacyResultSchema,
	tagDictionaryLegacySearchSchema,
	tagDictionaryMigrationSchema,
	tagDictionaryResolveInputSchema,
	tagDictionaryResolveResultSchema,
	tagDictionarySearchResultSchema,
	tagDictionarySearchSchema,
	tagDictionaryStatusSchema,
} from "../tags/dictionary";
import {
	managedTagSchema,
	newTagSchema,
	tagListInputSchema,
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

	dictionaryResolve: oc
		.meta(
			openapi({
				method: "POST",
				path: "/tags/dictionary/resolve",
				tags: ["Tags"],
				summary: "Danbooruタグ辞書の一括解決",
				description: `複数のタグ名をローカルのDanbooruタグ辞書だけで一括解決し、入力順・1対1対応で結果（matched / ambiguous / not_found）を返します。Wiki本文の取得やDanbooru HTTP APIへのフォールバックは行いません。1リクエストあたり最大${TAG_DICTIONARY_RESOLVE_MAX_BATCH}件まで指定できます。それ以上の件数は${TAG_DICTIONARY_RESOLVE_MAX_BATCH}件ごとに分割して呼び出してください。`,
			}),
		)
		.input(tagDictionaryResolveInputSchema)
		.output(tagDictionaryResolveResultSchema),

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

	managementList: oc
		.meta(omitFromMcp)
		.meta(
			openapi({
				method: "GET",
				path: "/tags/management/list",
				tags: ["Tags"],
				summary: "ライブラリのタグと関連メディア数を取得",
				description: "削除済みのメディアとネガティブタグを件数から除外します。",
			}),
		)
		.output(managedTagSchema.array()),
	list: oc
		.meta(
			openapi({
				method: "GET",
				path: "/tags",
				tags: ["Tags"],
				summary: "タグ一覧取得",
				description:
					"登録済みのタグを一覧で取得します。query（部分一致）、limit（1〜1000）、offsetを指定して絞り込みやページングが可能です。省略時は全件を返します。",
			}),
		)
		.input(tagListInputSchema)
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
