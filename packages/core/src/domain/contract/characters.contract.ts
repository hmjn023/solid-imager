import { OutputSchema } from "./output-schema";
import { characterOutput, characterListOutput } from "./entity-output";
import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import * as ark from "../../validation";
import {
	characterSchema,
	startCharacterClusteringSchema,
	newCharacterSchema,
	updateCharacterSchema,
	clusteringRunSummarySchema,
	clusteringGroupsRequestSchema,
	clusteringGroupsResponseSchema,
	clusteringMediaRequestSchema,
	clusteringMediaResponseSchema,
} from "../characters/schemas";

export const charactersContract = {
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
		.output(ark.object({ jobId: ark.uuid() })),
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
		.output(ark.array(clusteringRunSummarySchema)),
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
		.output(new OutputSchema(ark.array(characterSchema), characterListOutput)),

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
		.input(ark.object({ id: ark.uuid() }))
		.output(new OutputSchema(characterSchema, characterOutput)),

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
		.output(new OutputSchema(characterSchema, characterOutput)),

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
			ark.object({
				id: ark.uuid(),
				data: updateCharacterSchema,
			}),
		)
		.output(new OutputSchema(characterSchema, characterOutput)),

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
		.input(ark.object({ id: ark.uuid() })),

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
		.input(ark.object({ mediaId: ark.uuid() }))
		.output(new OutputSchema(ark.array(characterSchema), characterListOutput)),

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
			ark.object({
				mediaId: ark.uuid(),
				characterId: ark.uuid(),
			}),
		)
		.output(ark.object({ success: ark.boolean() })),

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
			ark.object({
				mediaId: ark.uuid(),
				characterId: ark.uuid(),
			}),
		)
		.output(ark.object({ success: ark.boolean() })),
};
