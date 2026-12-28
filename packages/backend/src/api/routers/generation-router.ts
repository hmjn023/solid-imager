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
