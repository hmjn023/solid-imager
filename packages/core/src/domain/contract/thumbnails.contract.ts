import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import * as ark from "../../validation";
import {
	generateThumbnailsRequestSchema,
	generateThumbnailsResponseSchema,
} from "../thumbnails/schemas";

export const thumbnailsContract = {
	generate: oc
		.meta(
			openapi({
				method: "POST",
				path: "/thumbnails/generation",
				tags: ["Thumbnails"],
				summary: "サムネイル生成",
				description:
					"指定したメディアソースやメディアを対象にサムネイルを生成し、生成結果を返します。",
			}),
		)
		.input(generateThumbnailsRequestSchema)
		.output(generateThumbnailsResponseSchema),

	clear: oc
		.meta(
			openapi({
				method: "DELETE",
				path: "/sources/{sourceId}/thumbnails",
				tags: ["Thumbnails"],
				summary: "サムネイルキャッシュ削除",
				description:
					"指定したメディアソースのサムネイルキャッシュを削除します。",
			}),
		)
		.input(ark.object({ sourceId: ark.uuid() })),
};
