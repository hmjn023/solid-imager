import "../../ark.config";
import { openapi } from "@orpc/openapi";
import { asyncIteratorObject, oc } from "@orpc/contract";
import { type } from "arktype";
import {
	jobDtoSchema,
	batchTargetsInputSchema,
	batchTargetsSchema,
	jobIdRequestSchema,
	retryJobRequestSchema,
	jobListRequestSchema,
	jobListResponseSchema,
} from "../jobs/schemas";
import { jobEventSchema } from "../sources/events";
import { isPlainObject } from "../shared/primitives";
import { binaryResponseBody } from "./binary-response";
import { JOB_ARTIFACT_ROUTE } from "./http-paths";
import { omitFromMcp } from "./publication";

import {
	processingListSchema,
	processingPageSchema,
	processingSummarySchema,
	processingTargetSchema,
} from "../processing/schemas";

export const jobsContract = {
	processingSummary: oc
		.meta(omitFromMcp)
		.meta(
			openapi({
				method: "GET",
				path: "/jobs/media/processing/summary",
				tags: ["Jobs"],
				summary: "メディアと領域の失敗・未検証の処理件数",
			}),
		)
		.input(type({}).narrow(isPlainObject))
		.output(processingSummarySchema),
	processing: oc
		.meta(omitFromMcp)
		.meta(
			openapi({
				method: "GET",
				path: "/jobs/media/processing",
				tags: ["Jobs"],
				summary: "メディア処理状態の一覧",
			}),
		)
		.input(processingListSchema)
		.output(processingPageSchema),
	retryProcessing: oc
		.meta(omitFromMcp)
		.meta(
			openapi({
				method: "POST",
				path: "/jobs/media/retry",
				tags: ["Jobs"],
				summary: "メディアの指定工程を再処理",
			}),
		)
		.input(processingTargetSchema)
		.output(type("boolean")),
	types: oc
		.meta(
			openapi({
				method: "GET",
				path: "/jobs/types",
				tags: ["Jobs"],
				summary: "ジョブ一覧で選択できる種類",
			}),
		)
		.output(type("string[]")),
	targets: oc
		.meta(
			openapi({
				method: "GET",
				path: "/jobs/{id}/targets",
				tags: ["Jobs"],
				summary: "バッチの処理対象一覧",
			}),
		)
		.input(batchTargetsInputSchema)
		.output(batchTargetsSchema),
	activeBatches: oc
		.meta(
			openapi({
				method: "GET",
				path: "/jobs/batches/active",
				tags: ["Jobs"],
				summary: "Managerの実行中バッチ一覧",
			}),
		)
		.input(type({}).narrow(isPlainObject))
		.output(jobDtoSchema.array()),
	badge: oc
		.meta(omitFromMcp)
		.meta(
			openapi({
				method: "GET",
				path: "/jobs/badge",
				tags: ["Jobs"],
				summary: "進行中と失敗のジョブ件数",
			}),
		)
		.output(
			type({
				active: "0 <= number.integer <= 9007199254740991",
				failed: "0 <= number.integer <= 9007199254740991",
			}),
		),
	list: oc
		.meta(
			openapi({
				method: "GET",
				path: "/jobs",
				tags: ["Jobs"],
				summary: "ジョブ一覧取得",
				description:
					"バックグラウンドジョブを指定条件で絞り込み、実行中・待機中・履歴の順に取得します。実行中と待機中は並列処理群、タグ付け、Embedding、CCIPの順で、履歴は終了日時の新しい順に並びます。",
			}),
		)
		.input(jobListRequestSchema)
		.output(jobListResponseSchema),
	get: oc
		.meta(
			openapi({
				method: "GET",
				path: "/jobs/{id}",
				tags: ["Jobs"],
				summary: "ジョブ詳細取得",
				description:
					"UUIDで指定したバックグラウンドジョブの状態と詳細を取得します。",
			}),
		)
		.input(jobIdRequestSchema)
		.output(jobDtoSchema),
	downloadArtifact: oc
		.meta(omitFromMcp)
		.meta(
			openapi({
				method: "GET",
				path: JOB_ARTIFACT_ROUTE,
				responseBodyHint: "octet-stream",
				tags: ["Jobs"],
				summary: "ジョブ成果物ダウンロード",
				description:
					"完了したジョブが生成した成果物をストリームとしてダウンロードします。成果物のないジョブでは取得できません。",
			}),
		)
		.input(jobIdRequestSchema)
		.output(binaryResponseBody("application/octet-stream")),
	retry: oc
		.meta(
			openapi({
				method: "POST",
				path: "/jobs/{id}/retry",
				tags: ["Jobs"],
				summary: "ジョブ再実行",
				description:
					"一括取り込み・EmbeddingGemmaの親ジョブは対象別の失敗工程を再投入します。単独ジョブは失敗したジョブを再実行します。",
			}),
		)
		.input(retryJobRequestSchema)
		.output(jobDtoSchema),
	delete: oc
		.meta(omitFromMcp)
		.meta(
			openapi({
				method: "DELETE",
				path: "/jobs/{id}",
				tags: ["Jobs"],
				summary: "ジョブ履歴の削除",
				description:
					"終了済みのジョブと配下の履歴を削除します。メディアや取り込み承認記録は削除しません。",
			}),
		)
		.input(jobIdRequestSchema)
		.output(jobIdRequestSchema),
	cancel: oc
		.meta(
			openapi({
				method: "POST",
				path: "/jobs/{id}/cancel",
				tags: ["Jobs"],
				summary: "ジョブキャンセル",
				description:
					"一括取り込みではその親に属する待機工程を取り消し、実行中の工程に取消を要求します。単独ジョブにも同じ待機・実行中の規則を適用します。取消要求は非終端イベント、取消確定は終端イベントとして通知します。",
			}),
		)
		.input(jobIdRequestSchema)
		.output(jobDtoSchema),
	events: oc
		.meta(
			openapi({
				method: "GET",
				path: "/jobs/events",
				tags: ["Jobs"],
				summary: "ジョブイベント購読",
				description:
					"ジョブの進捗や状態変化をリアルタイムに受け取るイベントストリームを開始します。",
			}),
		)
		.input(
			type({
				"replaySince?": type(
					"0 <= number.integer <= 9007199254740991",
				).describe(
					"再送するイベントの最古の時刻（Unix epoch ミリ秒、指定時刻を含む）",
				),
			})
				.narrow(isPlainObject)
				.or("undefined"),
		)
		.output(asyncIteratorObject(jobEventSchema)),
};
