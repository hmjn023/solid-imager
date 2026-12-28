import "../../ark.config";
import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { type } from "arktype";
import {
	generationSettings,
	generationStatus,
	preparedGeneration,
} from "../generation-presets/generation";
import { uuidSchema } from "../shared/primitives";
import { omitFromMcp } from "./publication";

const tags = ["Generation"];
const run = type({ id: uuidSchema });
const command = oc.meta(omitFromMcp);
export const generationContract = {
	prepare: command
		.meta(
			openapi({
				method: "POST",
				path: "/generation/prepare",
				tags,
				summary: "生成条件を合成して検証",
			}),
		)
		.input(generationSettings)
		.output(preparedGeneration),
	run: command
		.meta(
			openapi({
				method: "POST",
				path: "/generation/{id}/run",
				tags,
				summary: "検証済みの生成を開始",
			}),
		)
		.input(run)
		.output(generationStatus),
	status: command
		.meta(
			openapi({
				method: "GET",
				path: "/generation/{id}",
				tags,
				summary: "生成状況と出力を取得",
			}),
		)
		.input(run)
		.output(generationStatus),
	cancel: command
		.meta(
			openapi({
				method: "POST",
				path: "/generation/{id}/cancel",
				tags,
				summary: "対象の生成を中止",
			}),
		)
		.input(run)
		.output(generationStatus),
};
