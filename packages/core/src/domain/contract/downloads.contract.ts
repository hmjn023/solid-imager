import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import * as ark from "../../validation";
import { bulkDownloadRequestSchema } from "../media/schemas";

export const downloadsContract = {
	start: oc
		.meta(
			openapi({
				method: "POST",
				path: "/downloads",
				tags: ["Downloads"],
				summary: "一括ダウンロードの開始",
				description:
					"指定されたダウンロード項目を処理するバックグラウンドジョブを作成します。開始件数、スキップ件数、結果メッセージを返します。",
			}),
		)
		.input(bulkDownloadRequestSchema)
		.output(
			ark.object({
				success: ark.boolean(),
				jobCount: ark.number(),
				batchId: ark.uuid().optional(),
				skippedCount: ark.number(),
				message: ark.string(),
			}),
		),
};
