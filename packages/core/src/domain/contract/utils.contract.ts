import { openapi } from "@orpc/openapi";
import { oc } from "@orpc/contract";
import * as ark from "../../validation";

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
		.input(ark.object({ url: ark.url() }))
		.output(
			ark
				.instanceof(Blob)
				.meta({ type: "string", format: "binary", contentMediaType: "*/*" }),
		),
};
