import { implement, ORPCError } from "@orpc/server";
import { generationContract } from "@solid-imager/core/contract";
import { generationRecord } from "@solid-imager/core/generation-presets";
import { type } from "arktype";
import { history, importOutput, register } from "../../generation/history";
import { GenerationError } from "../../generation/errors";
const os = implement(generationContract);
async function save<T>(action: () => Promise<T>) {
	try {
		return await action();
	} catch (error) {
		if (error instanceof GenerationError)
			throw new ORPCError("CONFLICT", { message: error.message });
		throw new ORPCError("INTERNAL_SERVER_ERROR", {
			message: "Could not save generation record",
		});
	}
}
export const generationRouter = os.router({
	history: os.history.handler(({ input }) => history(input.mediaId)),
	register: os.register.handler(({ input: { mediaId, ...record } }) =>
		save(() => register(mediaId, record)),
	),
	importOutput: os.importOutput.handler(({ input }) => {
		const record = generationRecord(JSON.parse(input.record));
		if (record instanceof type.errors)
			throw new ORPCError("BAD_REQUEST", {
				message: "Invalid generation record",
			});
		if (!["image/png", "image/jpeg", "image/webp"].includes(input.file.type))
			throw new ORPCError("BAD_REQUEST", {
				message: "Unsupported image format",
			});
		return save(() => importOutput(record, input.sourceId, input.file));
	}),
});
