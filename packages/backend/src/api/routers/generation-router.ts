import { history, importOutput } from "../../generation/history";
import { GenerationError } from "../../generation/errors";
import { implement, ORPCError } from "@orpc/server";
import { generationContract } from "@solid-imager/core/contract";
import { prepare, generationAction } from "../../generation/jobs";
const os = implement(generationContract);
async function checked<T>(action: () => Promise<T>) {
	try {
		return await action();
	} catch (error) {
		throw new ORPCError("BAD_REQUEST", {
			message:
				error instanceof GenerationError
					? error.message
					: "Generation failed. Check the workflow profile and connection.",
		});
	}
}
export const generationRouter = os.router({
	importOutput: os.importOutput.handler(({ input }) =>
		checked(() => importOutput(input.id, input.artifactId, input.sourceId)),
	),
	history: os.history.handler(({ input }) =>
		checked(() => history(input.mediaId)),
	),
	prepare: os.prepare.handler(({ input }) => checked(() => prepare(input))),
	run: os.run.handler(({ input }) =>
		checked(() => generationAction(input.id, "run")),
	),
	status: os.status.handler(({ input }) =>
		checked(() => generationAction(input.id, "status")),
	),
	cancel: os.cancel.handler(({ input }) =>
		checked(() => generationAction(input.id, "cancel")),
	),
});
