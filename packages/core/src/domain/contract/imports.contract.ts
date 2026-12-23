import { openapi } from "@orpc/openapi";
import { asyncIteratorObject, oc } from "@orpc/contract";
import * as ark from "../../validation";
import {
	downloadItemSchema,
	mediaDumpItemSchema,
	pendingImportCountSchema,
	pendingImportJobSchema,
} from "../media/schemas";
import { importEventSchema } from "../sources/events";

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
			ark.object({
				items: ark.array(
					downloadItemSchema.extend({
						authors: mediaDumpItemSchema.shape.authors,
						regions: mediaDumpItemSchema.shape.regions,
					}),
				),
			}),
		)
		.output(
			ark.object({
				addedCount: ark.number().int().nonnegative(),
				skippedCount: ark.number().int().nonnegative(),
				restoredCount: ark.number().int().nonnegative(),
				warnings: ark.array(ark.string()).optional(),
				createdRequests: ark
					.array(
						ark.object({
							id: ark.uuid(),
							targetUrl: ark.url(),
						}),
					)
					.optional(),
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
		.output(ark.array(pendingImportJobSchema)),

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
		.input(ark.object({ jobIds: ark.array(ark.uuid()) }))
		.output(ark.array(ark.uuid())),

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
			ark.object({
				jobIds: ark.array(ark.uuid()),
				targetSourceId: ark.uuid(),
			}),
		)
		.output(
			ark.object({
				success: ark.boolean(),
				processedCount: ark.number(),
				batchId: ark.uuid().optional(),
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
		.input(ark.object({ jobIds: ark.array(ark.uuid()) }))
		.output(ark.object({ success: ark.boolean() })),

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
