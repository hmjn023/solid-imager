import { OutputSchema } from "./output-schema";
import {
	regionTargetsOutput,
	regionsOutput,
	regionSearchOutput,
} from "../tagging/region-output";
import {
	embeddingOutput,
	distancesOutput,
	vectorStatusOutput,
	healthOutput,
	targetCountOutput,
	startJobOutput,
	mediaCcipOutput,
} from "../tagging/ai-output";
import {
	regionSchema,
	regionSimilarityStatusSchema,
	queueRegionsSchema,
	regionChangeSchema,
	regionKindSchema,
	regionTargetSchema,
	regionRefSchema,
	regionSearchSchema,
	similarRegionsInputSchema,
	similarRegionsResultSchema,
} from "../tagging/regions";
import { characterCropSchema } from "../tagging/schemas";
import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import * as ark from "../../validation";
import {
	embeddingResponseSchema,
	embeddingTextRequestSchema,
} from "../search/embedding";
import {
	aiHealthResponseSchema,
	batchCcipExtractionRequestSchema,
	batchTaggingRequestSchema,
	batchTargetCountResponseSchema,
	ccipDifferenceRequestSchema,
	ccipDistancesRequestSchema,
	ccipDistancesResponseSchema,
	ccipExtractionRequestSchema,
	ccipFeatureRequestSchema,
	ccipVectorStatusSchema,
	detectAndCropResponseSchema,
	oppaiOracleResponseSchema,
	startBatchTaggingResponseSchema,
	mediaCcipResponseSchema,
	startCcipExtractionResponseSchema,
	taggingResponseSchema,
	tagImageRequestSchema,
} from "../tagging/schemas";

export const aiContract = {
	queueRegionTags: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/queue-tags",
				tags: ["AI"],
				summary: "選択領域の登録とAI抽出の予約",
			}),
		)
		.input(queueRegionsSchema)
		.output(ark.object({ jobIds: ark.array(ark.uuid()) })),
	regionSimilarityStatus: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/similarity-status",
				tags: ["AI"],
				summary: "領域の類似検索に使用できるモデルと抽出状況を確認",
			}),
		)
		.input(regionRefSchema.pick({ mediaId: true, id: true }))
		.output(regionSimilarityStatusSchema),
	similarRegions: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/similar",
				tags: ["AI"],
				summary: "Find similar regions or media with CCIP or EmbeddingGemma 2",
				description:
					"Compare a registered region against registered regions and full media using CCIP or EmbeddingGemma 2, optionally across all sources.",
			}),
		)
		.input(similarRegionsInputSchema)
		.output(similarRegionsResultSchema),
	searchRegions: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/searchRegions",
				tags: ["AI"],
				summary: "searchRegions",
			}),
		)
		.input(regionSearchSchema)
		.output(
			new OutputSchema(
				ark.array(regionSchema.extend({ mediaSourceId: ark.uuid() })),
				regionSearchOutput,
			),
		),
	materializeRegion: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/materializeRegion",
				tags: ["AI"],
				summary: "materializeRegion",
			}),
		)
		.input(regionRefSchema.extend({ transparent: ark.boolean() }))
		.output(ark.object({ mediaId: ark.uuid() })),
	renderRegion: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/renderRegion",
				tags: ["AI"],
				summary: "renderRegion",
			}),
		)
		.input(regionRefSchema.extend({ transparent: ark.boolean() }))
		.output(characterCropSchema),
	regionTargets: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/regionTargets",
				tags: ["AI"],
				summary: "regionTargets",
			}),
		)
		.input(ark.object({ kind: regionKindSchema, query: ark.string().max(200) }))
		.output(
			new OutputSchema(ark.array(regionTargetSchema), regionTargetsOutput),
		),
	changeRegion: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/changeRegion",
				tags: ["AI"],
				summary: "changeRegion",
			}),
		)
		.input(regionChangeSchema)
		.output(new OutputSchema(ark.array(regionSchema), regionsOutput)),
	listRegions: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/listRegions",
				tags: ["AI"],
				summary: "listRegions",
			}),
		)
		.input(ark.object({ mediaId: ark.uuid() }))
		.output(new OutputSchema(ark.array(regionSchema), regionsOutput)),
	offload: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/offload",
				tags: ["AI"],
				summary: "実行中の推論終了後にモデルを解放",
			}),
		)
		.input(ark.object({}))
		.output(ark.object({})),
	startEmbeddingExtraction: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/embedding-extractions",
				tags: ["AI"],
				summary: "単一メディアのEmbeddingGemma 2索引作成ジョブを開始",
				description:
					"ローカルソースの画像または動画サムネイルを解析します。動画は代表サムネイル1枚から索引を作成します。",
			}),
		)
		.input(ccipExtractionRequestSchema)
		.output(
			new OutputSchema(startCcipExtractionResponseSchema, startJobOutput),
		),
	embeddingImage: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/embeddings/image",
				tags: ["AI"],
				summary: "EmbeddingGemma 2 画像特徴抽出",
			}),
		)
		.input(ark.object({ file: ark.file() }))
		.output(new OutputSchema(embeddingResponseSchema, embeddingOutput)),
	embeddingText: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/embeddings/text",
				tags: ["AI"],
				summary: "EmbeddingGemma 2 検索文特徴抽出",
			}),
		)
		.input(embeddingTextRequestSchema)
		.output(new OutputSchema(embeddingResponseSchema, embeddingOutput)),
	scanBatchEmbeddingTargets: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/embedding-batches/targets",
				tags: ["AI"],
				summary: "EmbeddingGemma 2 索引の作成対象数",
			}),
		)
		.input(batchCcipExtractionRequestSchema)
		.output(
			new OutputSchema(batchTargetCountResponseSchema, targetCountOutput),
		),
	startBatchEmbeddingExtraction: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/embedding-batches",
				tags: ["AI"],
				summary: "EmbeddingGemma 2 画像・動画索引作成ジョブを開始",
				description:
					"ローカルソースの画像と動画サムネイルを一括で索引登録します。既存の動画も対象です。",
			}),
		)
		.input(batchCcipExtractionRequestSchema)
		.output(
			new OutputSchema(startCcipExtractionResponseSchema, startJobOutput),
		),
	health: oc
		.meta(
			openapi({
				method: "GET",
				path: "/ai/health",
				tags: ["AI"],
				summary: "AIサービス状態確認",
				description:
					"画像解析やタグ付けに使うAIサービスが稼働しているか確認します。各AI機能の利用前に接続状態を確認できます。",
			}),
		)
		.output(new OutputSchema(aiHealthResponseSchema, healthOutput)),
	tag: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/tag",
				tags: ["AI"],
				summary: "画像・動画サムネイルの自動タグ付け",
				description:
					"画像ファイルまたはローカルソースのメディアIDを受け取り、利用可能なモデルで解析します。動画は代表サムネイル1枚を解析し、メディアID指定時は元のメディアにタグを保存します。",
			}),
		)

		.input(ark.union([ark.object({ file: ark.file() }), tagImageRequestSchema]))
		.output(taggingResponseSchema),

	tagOppaiOracle: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/tag/oppai-oracle",
				tags: ["AI"],
				summary: "OppaiOracleで画像・動画サムネイルをタグ付け",
				description:
					"画像ファイルまたはローカルソースのメディアIDをOppaiOracleで解析します。動画は代表サムネイル1枚を使い、検出結果とタグ候補を返します。",
			}),
		)

		.input(ark.union([ark.object({ file: ark.file() }), tagImageRequestSchema]))
		.output(oppaiOracleResponseSchema),

	ccipFeature: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/ccip/features",
				tags: ["AI"],
				summary: "CCIP特徴量の抽出",
				description:
					"画像ファイルまたはローカルソースのメディアIDからCCIP特徴量を計算します。動画は代表サムネイル1枚を使い、キャラクター類似検索や比較に利用できます。",
			}),
		)
		.input(
			ark.union([ark.object({ file: ark.file() }), ccipFeatureRequestSchema]),
		),

	ccipDifference: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/ccip/difference",
				tags: ["AI"],
				summary: "画像のCCIP差分計算",
				description:
					"2枚の画像を指定してCCIP特徴量の差分を計算し、画像間の違いを返します。",
			}),
		)
		.input(ccipDifferenceRequestSchema),

	ccipDistances: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/ccip/distances",
				tags: ["AI"],
				summary: "CCIP距離の計算",
				description:
					"基準画像と比較対象の画像群を受け取り、CCIP特徴量に基づく距離を返します。",
			}),
		)

		.input(ccipDistancesRequestSchema)
		.output(new OutputSchema(ccipDistancesResponseSchema, distancesOutput)),

	ccipVectorStatus: oc
		.meta(
			openapi({
				method: "GET",
				path: "/ai/ccip/vector-status",
				tags: ["AI"],
				summary: "メディアのCCIP登録状態取得",
				description:
					"指定したメディアに対するCCIP特徴量の抽出・ベクトル登録状態を取得します。",
			}),
		)

		.input(
			ccipExtractionRequestSchema.pick({ mediaSourceId: true, mediaId: true }),
		)
		.output(new OutputSchema(ccipVectorStatusSchema, vectorStatusOutput)),

	startCcipExtraction: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/ccip/extractions",
				tags: ["AI"],
				summary: "CCIP特徴量抽出の開始",
				description:
					"指定したローカル画像または動画サムネイルのCCIP特徴量を抽出し、元メディアのベクトルとして登録するジョブを開始します。",
			}),
		)

		.input(
			ccipExtractionRequestSchema.extend({
				trackJob: ark
					.boolean()
					.optional()
					.describe("Keep an inspectable job history entry for this request."),
			}),
		)
		.output(new OutputSchema(mediaCcipResponseSchema, mediaCcipOutput)),

	scanBatchCcipTargets: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/ccip/batches/targets",
				tags: ["AI"],
				summary: "CCIP一括処理対象の確認",
				description:
					"指定条件に一致し、CCIP特徴量抽出の対象となるメディア数を確認します。",
			}),
		)

		.input(batchCcipExtractionRequestSchema)
		.output(
			new OutputSchema(batchTargetCountResponseSchema, targetCountOutput),
		),

	startBatchCcipExtraction: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/ccip/batches",
				tags: ["AI"],
				summary: "CCIP一括抽出の開始",
				description:
					"指定条件に一致するローカル画像と動画サムネイルを対象に、CCIP特徴量を一括抽出するジョブを開始します。",
			}),
		)

		.input(batchCcipExtractionRequestSchema)
		.output(
			new OutputSchema(startCcipExtractionResponseSchema, startJobOutput),
		),

	scanBatchTaggingTargets: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/tagging-batches/targets",
				tags: ["AI"],
				summary: "一括タグ付け対象の確認",
				description:
					"指定条件に一致し、自動タグ付けの対象となるメディア数を確認します。",
			}),
		)

		.input(batchTaggingRequestSchema)
		.output(
			new OutputSchema(batchTargetCountResponseSchema, targetCountOutput),
		),

	startBatchTagging: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/tagging-batches",
				tags: ["AI"],
				summary: "一括タグ付けの開始",
				description:
					"指定条件に一致するローカル画像と動画サムネイルを対象に、自動タグ付けジョブを開始します。",
			}),
		)

		.input(batchTaggingRequestSchema)
		.output(new OutputSchema(startBatchTaggingResponseSchema, startJobOutput)),

	segmentRegion: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/segment",
				tags: ["AI"],
				summary: "切り抜き画像の背景透過",
				description:
					"アップロードされた領域を再検出せず、このサーバーで背景を透過して同じサイズのPNGを返します。",
			}),
		)
		.input(ark.object({ file: ark.file() }))
		.output(ark.object({ imageBase64: ark.base64().min(1) })),

	detectAndCropCharacters: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/character-crops",
				tags: ["AI"],
				summary: "キャラクター領域の検出と切り抜き",
				description:
					"画像ファイルまたはメディアIDからキャラクター領域を検出して切り抜きます。必要に応じて背景を透過できます。",
			}),
		)

		.input(
			ark.union([
				ark.object({
					mediaId: ark.uuid(),
					transparent: ark.boolean().optional().default(false),
				}),
				ark.object({
					file: ark.file(),
					// Multipart sends booleans as text. Never coerce the string "false" by truthiness.
					transparent: ark
						.union([
							ark.boolean(),
							ark
								.enum(["true", "false"])
								.transform((value) => value === "true"),
						])
						.optional()
						.default(false),
				}),
			]),
		)
		.output(detectAndCropResponseSchema),
};
