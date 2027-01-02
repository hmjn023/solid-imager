import "../../ark.config";
import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { type } from "arktype";
import {
	characterSchema,
	characterPortraitSchema,
	portraitRequestSchema,
	clusteringGroupsRequestSchema,
	clusteringGroupsResponseSchema,
	clusteringMediaRequestSchema,
	clusteringMediaResponseSchema,
	clusteringRunSummarySchema,
	newCharacterSchema,
	startCharacterClusteringSchema,
	updateCharacterSchema,
} from "../characters/schemas";
import { uuidSchema } from "../shared/primitives";

export const charactersContract = {
	portraits: oc
		.meta(
			openapi({
				method: "POST",
				path: "/characters/portraits/query",
				tags: ["Characters"],
				summary: "キャラクターの代表画像を取得",
				description:
					"通常は各キャラクターの代表画像を1件ずつ取得します。offset指定時は1人の候補を最大25件取得します。",
			}),
		)
		.input(portraitRequestSchema)
		.output(characterPortraitSchema.array()),
	startClustering: oc
		.meta(
			openapi({
				method: "POST",
				path: "/characters/clustering-runs",
				tags: ["Characters"],
				summary: "キャラクタークラスタリングを開始",
				description:
					"保存済みCCIPのsolo画像から近傍を抽出し、HDBSCANの結果を新規保存するジョブを投入します。",
			}),
		)
		.input(startCharacterClusteringSchema)
		.output(type({ jobId: uuidSchema })),
	clusteringRuns: oc
		.meta(
			openapi({
				method: "GET",
				path: "/characters/clustering-runs",
				tags: ["Characters"],
				summary: "保存済みクラスタリング結果一覧",
				description: "保存済み解析結果の条件と件数を取得します。",
			}),
		)
		.output(clusteringRunSummarySchema.array()),
	clusteringGroups: oc
		.meta(
			openapi({
				method: "GET",
				path: "/characters/clustering-runs/{runId}/groups",
				tags: ["Characters"],
				summary: "クラスタリングのグループ一覧",
				description:
					"既存ラベル・ファイル名で絞り込み、代表例と境界例をページ取得します。",
			}),
		)
		.input(clusteringGroupsRequestSchema)
		.output(clusteringGroupsResponseSchema),
	clusteringMedia: oc
		.meta(
			openapi({
				method: "GET",
				path: "/characters/clustering-runs/{runId}/groups/{clusterId}/media",
				tags: ["Characters"],
				summary: "クラスタ・ノイズの画像一覧",
				description:
					"指定グループまたはノイズの全画像をページ取得し、別設定での所属先も確認します。",
			}),
		)
		.input(clusteringMediaRequestSchema)
		.output(clusteringMediaResponseSchema),
	list: oc
		.meta(
			openapi({
				method: "GET",
				path: "/characters",
				tags: ["Characters"],
				summary: "キャラクター一覧取得",
				description: "登録済みのキャラクターを一覧で取得します。",
			}),
		)
		.output(characterSchema.array()),

	get: oc
		.meta(
			openapi({
				method: "GET",
				path: "/characters/{id}",
				tags: ["Characters"],
				summary: "キャラクター取得",
				description: "UUIDで指定したキャラクターの情報を取得します。",
			}),
		)
		.input(type({ id: uuidSchema }))
		.output(characterSchema),

	create: oc
		.meta(
			openapi({
				method: "POST",
				path: "/characters",
				tags: ["Characters"],
				summary: "キャラクター作成",
				description: "新しいキャラクターを登録します。",
			}),
		)
		.input(newCharacterSchema)
		.output(characterSchema),

	update: oc
		.meta(
			openapi({
				method: "PATCH",
				path: "/characters/{id}",
				tags: ["Characters"],
				summary: "キャラクター更新",
				description: "UUIDで指定したキャラクターの情報を更新します。",
			}),
		)
		.input(
			type({
				id: uuidSchema,
				data: updateCharacterSchema,
			}),
		)
		.output(characterSchema),

	delete: oc
		.meta(
			openapi({
				method: "DELETE",
				path: "/characters/{id}",
				tags: ["Characters"],
				summary: "キャラクター削除",
				description: "UUIDで指定したキャラクターを削除します。",
			}),
		)
		.input(type({ id: uuidSchema })),

	listForMedia: oc
		.meta(
			openapi({
				method: "GET",
				path: "/media/{mediaId}/characters",
				tags: ["Characters"],
				summary: "メディアのキャラクター一覧取得",
				description:
					"指定したメディアに関連付けられているキャラクターを一覧で取得します。",
			}),
		)
		.input(type({ mediaId: uuidSchema }))
		.output(characterSchema.array()),

	addToMedia: oc
		.meta(
			openapi({
				method: "PUT",
				path: "/media/{mediaId}/characters/{characterId}",
				tags: ["Characters"],
				summary: "メディアにキャラクターを追加",
				description: "指定したキャラクターをメディアに関連付けます。",
			}),
		)
		.input(
			type({
				mediaId: uuidSchema,
				characterId: uuidSchema,
			}),
		)
		.output(type({ success: "boolean" })),

	removeFromMedia: oc
		.meta(
			openapi({
				method: "DELETE",
				path: "/media/{mediaId}/characters/{characterId}",
				tags: ["Characters"],
				summary: "メディアからキャラクターを削除",
				description: "指定したキャラクターとメディアの関連付けを解除します。",
			}),
		)
		.input(
			type({
				mediaId: uuidSchema,
				characterId: uuidSchema,
			}),
		)
		.output(type({ success: "boolean" })),
};
