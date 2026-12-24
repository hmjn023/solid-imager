import "../../ark.config";
import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import { type } from "arktype";
import { urlSchema } from "../shared/primitives";

export const utilsContract = {
	fetchUrl: oc
		.meta(
			openapi({
				method: "POST",
				path: "/utils/fetch-url",
				tags: ["Utilities"],
				summary: "URLの内容取得",
				description: "指定URLの内容をサーバーから取得し、Blobとして返します。",
			}),
		)
		.input(type({ url: urlSchema }))
		.output(
			type.instanceOf(Blob).configure({
				jsonSchema: {
					type: "string",
					format: "binary",
					contentMediaType: "*/*",
				},
			}),
		),
};
