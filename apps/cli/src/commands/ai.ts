import "@solid-imager/core/ark-config";
import { commandSchema } from "../command-schema";
import { renderStatus } from "./human-output";
import { Cli } from "incur";
import { type } from "arktype";
import { getClient } from "../orpc-client.ts";
import {
	getErrorMessage,
	globalOptionDescriptions,
	globalOptions,
} from "../utils.ts";

import type { BasicContext } from "./media.ts";

const tagArgs = type({ mediaId: "string" });
const tagOptions = globalOptions.merge({
	mediaSourceId: type("string").describe(
		"The source ID of the media (required by API)",
	),
});
const tagOptionDescriptions = {
	...globalOptionDescriptions,
	mediaSourceId: "The source ID of the media (required by API)",
} as const;

export const tagHandler = async (
	c: BasicContext<typeof tagArgs.infer, typeof tagOptions.infer>,
) => {
	const rpc = getClient(c.options.remote);
	try {
		const result = await rpc.ai.tag({
			mediaId: c.args.mediaId,
			mediaSourceId: c.options.mediaSourceId,
		});
		return c.ok({ result });
	} catch (e) {
		return c.error({ code: "AI_ERROR", message: getErrorMessage(e) });
	}
};

export const statusHandler = async (
	c: BasicContext<Record<string, never>, typeof globalOptions.infer>,
) => {
	try {
		const details = await getClient(c.options.remote)
			.ai.health()
			.catch(() => null);
		if (details?.status === "available") {
			return c.ok({ status: "online", details });
		}
		return c.error({
			code: "OFFLINE",
			message: details?.message ?? "AI service appears offline or unreachable.",
		});
	} catch (e) {
		return c.error({ code: "FETCH_ERROR", message: getErrorMessage(e) });
	}
};

export const aiCmd = Cli.create("ai", { description: "AI processing tools" })
	.command("tag", {
		description: "Trigger AI tagging for a remote media file",
		args: commandSchema(tagArgs),
		options: commandSchema(tagOptions, tagOptionDescriptions),
		run: tagHandler,
	})
	.command("status", {
		description: "Check AI service health",
		options: commandSchema(globalOptions, globalOptionDescriptions),
		run: statusHandler,
		render: renderStatus,
	});
