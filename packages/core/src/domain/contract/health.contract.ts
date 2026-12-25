import "../../ark.config";
import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { type } from "arktype";

export const healthContract = oc
	.meta(
		openapi({ method: "GET", path: "/health", summary: "サーバーの死活確認" }),
	)
	.output(
		type({
			service: "'solid-imager'",
			status: "'ok'",
		}),
	);
