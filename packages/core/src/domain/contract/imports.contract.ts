import "../../ark.config";
import { asyncIteratorObject, oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { type } from "arktype";
import {
	downloadItemSchema,
	mediaDumpAuthorsSchema,
	mediaDumpRegionsSchema,
	mediaDumpRegionReviewSchema,
	pendingImportCountSchema,
	pendingImportJobSchema,
} from "../media/schemas";
import { urlSchema, uuidSchema } from "../shared/primitives";
import { importEventSchema } from "../sources/events";

const bulkAddItemSchema = downloadItemSchema.merge({
	"authors?": mediaDumpAuthorsSchema,
	"regions?": mediaDumpRegionsSchema,
	"regionReview?": mediaDumpRegionReviewSchema,
});

const createdImportRequestSchema = type({
	id: uuidSchema,
	targetUrl: urlSchema,
});

export const importsContract = {
	bulkAdd: oc
		.meta(
			openapi({
				method: "POST",
				path: "/imports",
				tags: ["Imports"],
				summary: "インポート項目の一括登録",
				description:
					"ダウンロード情報などの項目をインポート待ちリストへまとめて追加します。",
			}),
		)
		.input(
			type({
				items: bulkAddItemSchema.array(),
			}),
		)
		.output(
			type({
				addedCount: "0 <= number.integer <= 9007199254740991",
				skippedCount: "0 <= number.integer <= 9007199254740991",
				restoredCount: "0 <= number.integer <= 9007199254740991",
				"warnings?": "string[]",
				"createdRequests?": createdImportRequestSchema.array(),
			}),
		),

	listPending: oc
		.meta(
			openapi({
				method: "GET",
				path: "/imports/pending",
				tags: ["Imports"],
				summary: "保留中インポート一覧取得",
				description: "処理待ちになっているインポートジョブを一覧で取得します。",
			}),
		)
		.output(pendingImportJobSchema.array()),

	countPending: oc
		.meta(
			openapi({
				method: "GET",
				path: "/imports/pending/count",
				tags: ["Imports"],
				summary: "保留中インポート件数取得",
				description: "現在処理待ちになっているインポート項目数を取得します。",
			}),
		)
		.output(pendingImportCountSchema),

	existingRequestIds: oc
		.meta(
			openapi({
				method: "POST",
				path: "/imports/existing-request-ids",
				tags: ["Imports"],
				summary: "インポート受付の確認",
				description:
					"指定された ID のうち、現在も存在するインポート受付を返します。",
			}),
		)
		.input(type({ jobIds: uuidSchema.array() }))
		.output(uuidSchema.array()),

	process: oc
		.meta(
			openapi({
				method: "POST",
				path: "/imports/process",
				tags: ["Imports"],
				summary: "インポート処理の実行",
				description:
					"pendingのインポート受付のみを承認し、download投入と受付の確定を同じトランザクションで保存します。再送で同じ受付を二重投入しません。",
			}),
		)
		.input(
			type({
				jobIds: uuidSchema.array(),
				targetSourceId: uuidSchema,
			}),
		)
		.output(
			type({
				success: "boolean",
				processedCount: "number",
				"batchId?": uuidSchema,
			}),
		),

	cancel: oc
		.meta(
			openapi({
				method: "POST",
				path: "/imports/cancel",
				tags: ["Imports"],
				summary: "インポート処理のキャンセル",
				description:
					"pendingのインポート受付のみを取り消します。投入済み受付や他の種類のジョブは変更しません。",
			}),
		)
		.input(type({ jobIds: uuidSchema.array() }))
		.output(type({ success: "boolean" })),

	events: oc
		.meta(
			openapi({
				method: "GET",
				path: "/imports/events",
				tags: ["Imports"],
				summary: "インポートイベント購読",
				description:
					"インポート処理の進捗や状態変化をリアルタイムに受け取るイベントストリームを開始します。",
			}),
		)
		.output(asyncIteratorObject(importEventSchema)),
};
