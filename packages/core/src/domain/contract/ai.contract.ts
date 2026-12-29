import "../../ark.config";
import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { type } from "arktype";
import {
	embeddingResponseSchema,
	embeddingTextRequestSchema,
} from "../search/embedding";
import { fileSchema, uuidSchema } from "../shared/primitives";
import {
	queueRegionsSchema,
	regionReviewQuerySchema,
	regionReviewItemSchema,
	approveRegionsSchema,
	regionChangeSchema,
	regionKindSchema,
	regionRefSchema,
	regionSchema,
	regionSearchSchema,
	regionSimilarityStatusSchema,
	regionTargetSchema,
	similarRegionsInputSchema,
	similarRegionsResultSchema,
} from "../tagging/regions";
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
	characterCropSchema,
	detectAndCropResponseSchema,
	mediaCcipResponseSchema,
	oppaiOracleResponseSchema,
	startBatchTaggingResponseSchema,
	startCcipExtractionResponseSchema,
	taggingResponseSchema,
	tagImageRequestSchema,
} from "../tagging/schemas";

const detectAndCropCharactersInputSchema = type({
	mediaId: uuidSchema,
	"transparent?": "boolean",
})
	.or({
		file: fileSchema,
		// Multipart sends booleans as text. Never coerce the string "false" by truthiness.
		"transparent?": "boolean | 'true' | 'false'",
	})
	.pipe((input) => {
		const transparent =
			typeof input.transparent === "boolean"
				? input.transparent
				: input.transparent === "true";
		if ("mediaId" in input) {
			return { mediaId: input.mediaId, transparent };
		}
		return { file: input.file, transparent };
	})
	.to(
		type({
			mediaId: uuidSchema,
			transparent: "boolean",
		}).or({
			file: fileSchema,
			transparent: "boolean",
		}),
	);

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
		.output(type({ jobIds: uuidSchema.array() })),
	regionSimilarityStatus: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/similarity-status",
				tags: ["AI"],
				summary: "領域の類似検索に使用できるモデルと抽出状況を確認",
			}),
		)
		.input(regionRefSchema.pick("mediaId", "id"))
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
		.output(regionSchema.merge({ mediaSourceId: uuidSchema }).array()),
	materializeRegion: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/materializeRegion",
				tags: ["AI"],
				summary: "materializeRegion",
			}),
		)
		.input(regionRefSchema.merge({ transparent: "boolean" }))
		.output(type({ mediaId: uuidSchema })),
	renderRegion: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/renderRegion",
				tags: ["AI"],
				summary: "renderRegion",
			}),
		)
		.input(regionRefSchema.merge({ transparent: "boolean" }))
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
		.input(type({ kind: regionKindSchema, query: "string <= 200" }))
		.output(regionTargetSchema.array()),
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
		.output(regionSchema.array()),
	startRegionDetection: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/detect",
				tags: ["AI"],
				summary: "未検出のローカル画像を対象に人物領域の一括抽出を開始",
			}),
		)
		.input(type({}))
		.output(type({ jobId: uuidSchema, total: "number.integer >= 0" })),
	listRegionReviews: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/reviews",
				tags: ["AI"],
				summary: "人物領域の確認対象を取得",
			}),
		)
		.input(regionReviewQuerySchema)
		.output(
			type({ items: regionReviewItemSchema.array(), hasMore: "boolean" }),
		),
	approveRegions: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/approve",
				tags: ["AI"],
				summary: "画像の候補を登録し確認済みにする",
			}),
		)
		.input(approveRegionsSchema)
		.output(type("boolean")),
	listRegions: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/regions/listRegions",
				tags: ["AI"],
				summary: "listRegions",
			}),
		)
		.input(type({ mediaId: uuidSchema }))
		.output(regionSchema.array()),
	offload: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/offload",
				tags: ["AI"],
				summary: "実行中の推論終了後にモデルを解放",
			}),
		)
		.input(type({}))
		.output(type({})),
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
		.output(startCcipExtractionResponseSchema),
	embeddingImage: oc
		.meta(
			openapi({
				method: "POST",
				path: "/ai/embeddings/image",
				tags: ["AI"],
				summary: "EmbeddingGemma 2 画像特徴抽出",
			}),
		)
		.input(type({ file: fileSchema }))
		.output(embeddingResponseSchema),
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
		.output(embeddingResponseSchema),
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
		.output(batchTargetCountResponseSchema),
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
		.output(startCcipExtractionResponseSchema),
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
		.output(aiHealthResponseSchema),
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
		.input(type({ file: fileSchema }).or(tagImageRequestSchema))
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
		.input(type({ file: fileSchema }).or(tagImageRequestSchema))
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
		.input(type({ file: fileSchema }).or(ccipFeatureRequestSchema)),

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
		.output(ccipDistancesResponseSchema),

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
		.input(ccipExtractionRequestSchema.pick("mediaSourceId", "mediaId"))
		.output(ccipVectorStatusSchema),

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
			ccipExtractionRequestSchema.merge({
				"trackJob?": type("boolean | undefined").configure({
					jsonSchema: {
						type: "boolean",
						description:
							"Keep an inspectable job history entry for this request.",
					},
				}),
			}),
		)
		.output(mediaCcipResponseSchema),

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
		.output(batchTargetCountResponseSchema),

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
		.output(startCcipExtractionResponseSchema),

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
		.output(batchTargetCountResponseSchema),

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
		.output(startBatchTaggingResponseSchema),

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
		.input(type({ file: fileSchema }))
		.output(type({ imageBase64: "string.base64 >= 1" })),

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
		.input(detectAndCropCharactersInputSchema)
		.output(detectAndCropResponseSchema),
};
