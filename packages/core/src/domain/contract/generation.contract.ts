import "../../ark.config";
import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { type } from "arktype";
import {
	generationRecord,
	generationHistory,
} from "../generation-presets/generation";
import { uuidSchema, fileSchema } from "../shared/primitives";
import { omitFromMcp } from "./publication";

const tags = ["Generation"];
const command = oc.meta(omitFromMcp);
const path = "/generation/media/{mediaId}";
export const generationContract = {
	history: command
		.meta(
			openapi({
				method: "GET",
				path,
				tags,
				summary: "画像に対応する生成条件を取得",
			}),
		)
		.input(type({ mediaId: uuidSchema }))
		.output(generationHistory.or("null")),
	register: command
		.meta(
			openapi({
				method: "PUT",
				path,
				tags,
				summary: "登録済みの画像に外部の生成記録を関連付ける",
				description:
					"同じ生成記録の再送は許可し、別の記録での上書きは拒否します。",
			}),
		)
		.input(generationRecord.merge({ mediaId: uuidSchema }))
		.output(generationHistory),
	importOutput: command
		.meta(
			openapi({
				method: "POST",
				path: "/generation/import",
				tags,
				summary: "外部で生成した画像と生成記録を一緒に保存",
				description:
					"multipart/form-data の file に画像、sourceId に保存先、record に PUT /generation/media/{mediaId} のリクエスト本文を JSON 文字列で指定します。",
			}),
		)
		.input(
			type({ sourceId: uuidSchema, file: fileSchema, record: "string.json" }),
		)
		.output(generationHistory),
};
