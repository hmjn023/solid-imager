import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import * as ark from "../../validation";

export const healthContract = oc
	.meta(
		openapi({ method: "GET", path: "/health", summary: "サーバーの死活確認" }),
	)
	.output(
		ark.object({
			service: ark.literal("solid-imager"),
			status: ark.literal("ok"),
		}),
	);
