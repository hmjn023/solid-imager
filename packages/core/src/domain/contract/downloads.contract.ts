import "../../ark.config";
import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { type } from "arktype";
import { bulkDownloadRequestSchema } from "../media/schemas";
import { uuidSchema } from "../shared/primitives";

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
			type({
				success: "boolean",
				jobCount: "number",
				"batchId?": uuidSchema,
				skippedCount: "number",
				message: "string",
			}),
		),
};
