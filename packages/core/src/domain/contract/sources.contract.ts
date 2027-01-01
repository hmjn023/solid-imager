import "../../ark.config";
import { openapi } from "@orpc/openapi";
import { asyncIteratorObject, oc } from "@orpc/contract";
import { type } from "arktype";
import {
	jobDtoSchema,
	sourceExportProvenanceFilterSchema,
	sourceExportScopeSchema,
} from "../jobs/schemas";
import { fileSchema, uuidSchema } from "../shared/primitives";
import { sourceEventSchema } from "../sources/events";
import {
	sourceSyncResultSchema,
	mediaSourceInfoSchema,
	mediaSourceStatusSchema,
	safeMediaSourceSchema,
} from "../sources/schemas";

/** Per-source outcome, retaining completed counts when a scan partially fails. */
export type SourceSyncResult = typeof sourceSyncResultSchema.infer;

export const sourcesContract = {
	list: oc
		.meta(
			openapi({
				method: "GET",
				path: "/sources",
				tags: ["Media Sources"],
				summary: "メディアソース一覧取得",
				description:
					"登録されているメディアソースの一覧を取得します。接続情報に含まれる機密情報は除外されます。",
			}),
		)
		.output(safeMediaSourceSchema.array()),

	get: oc
		.meta(
			openapi({
				method: "GET",
				path: "/sources/{id}",
				tags: ["Media Sources"],
				summary: "メディアソース取得",
				description:
					"UUIDで指定したメディアソースの情報を取得します。機密情報はレスポンスから除外されます。",
			}),
		)
		.input(type({ id: uuidSchema }))
		.output(safeMediaSourceSchema),

	create: oc
		.meta(
			openapi({
				method: "POST",
				path: "/sources",
				tags: ["Media Sources"],
				summary: "メディアソース作成",
				description: "ローカル、SFTP、S3などのメディアソースを新規登録します。",
			}),
		)
		.input(mediaSourceInfoSchema)
		.output(safeMediaSourceSchema),

	update: oc
		.meta(
			openapi({
				method: "PATCH",
				path: "/sources/{id}",
				tags: ["Media Sources"],
				summary: "メディアソース更新",
				description:
					"UUIDで指定したメディアソースの接続設定や表示情報を更新します。",
			}),
		)
		.input(
			type({
				id: uuidSchema,
				data: mediaSourceInfoSchema.partial(),
			}),
		)
		.output(safeMediaSourceSchema),

	delete: oc
		.meta(
			openapi({
				method: "DELETE",
				path: "/sources/{id}",
				tags: ["Media Sources"],
				summary: "メディアソース削除",
				description:
					"メディアソースを登録から削除し、そのソースのファイル監視を停止します。",
			}),
		)
		.input(type({ id: uuidSchema }))
		.output(type({ success: "boolean" })),

	sync: oc
		.meta(
			openapi({
				method: "POST",
				path: "/sources/sync",
				tags: ["Media Sources"],
				summary: "メディアソース同期",
				description:
					"指定したメディアソースを走査し、ファイルシステムとデータベースの登録内容を同期します。ソースごとの成功・失敗と、部分成功を含む追加・削除・失敗件数を返します。失敗時のfailureKindは、走査完了後の個別ファイル失敗をpartial、同期継続不能をfatalとして区別します。partialではファイル監視を継続します。",
			}),
		)
		.input(type({ ids: uuidSchema.array() }))
		.output(
			type({
				results: sourceSyncResultSchema.array(),
			}),
		),

	enqueueExport: oc
		.meta(
			openapi({
				method: "POST",
				path: "/sources/{id}/exports",
				tags: ["Media Sources"],
				summary: "メディアソースのエクスポート開始",
				description:
					"指定したメディアソースのデータをNDJSONまたはtar形式で出力するバックグラウンドジョブを開始します。includeImagesは既定でfalse（メタデータのみ）です。scopeを指定すると出力対象をメディアID配列（mediaIds、最大50000件、空配列は0件出力）または検索条件（search、指定ソース内のみ対象、0件一致は0件出力）に限定できます。provenanceを指定すると各メディアのtags/characters/ipsリンクを出自（source）で絞り込みます。",
			}),
		)
		.input(
			type({
				id: uuidSchema,
				mode: "'ndjson' | 'tar' = 'ndjson'",
				includeImages: "boolean = false",
				"scope?": sourceExportScopeSchema,
				"provenance?": sourceExportProvenanceFilterSchema,
			}),
		)
		.output(jobDtoSchema),

	enqueueImport: oc
		.meta(
			openapi({
				method: "POST",
				path: "/sources/{id}/imports",
				tags: ["Media Sources"],
				summary: "メディアソースのインポート開始",
				description:
					"NDJSONまたはtar形式のファイルを指定したメディアソースへ取り込むバックグラウンドジョブを開始します。",
			}),
		)
		.input(
			type({
				id: uuidSchema,
				mode: "'ndjson' | 'tar'",
				file: fileSchema,
			}),
		)
		.output(jobDtoSchema),

	status: oc
		.meta(
			openapi({
				method: "GET",
				path: "/sources/{id}/status",
				tags: ["Media Sources"],
				summary: "メディアソース状態取得",
				description:
					"メディアソースの走査状態、進捗、ファイル数などの統計情報を取得します。",
			}),
		)
		.input(type({ id: uuidSchema }))
		.output(mediaSourceStatusSchema),

	events: oc
		.meta(
			openapi({
				method: "GET",
				path: "/sources/{id}/events",
				tags: ["Media Sources"],
				summary: "メディアソースイベント購読",
				description:
					"指定したメディアソース、または全ソースの状態変化をリアルタイムに受け取るイベントストリームを開始します。",
			}),
		)
		.input(type({ id: uuidSchema.or("'*'") }))
		.output(asyncIteratorObject(sourceEventSchema)),
};
