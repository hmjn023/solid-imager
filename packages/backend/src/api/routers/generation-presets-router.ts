import { ResourceNotFoundError } from "@solid-imager/core/errors";
import { implement, ORPCError } from "@orpc/server";
import { generationPresetsContract } from "@solid-imager/core/contract";
import { createGenerationPresetService } from "@solid-imager/application/generation-presets";
import { DrizzleGenerationPresetRepository } from "../../db/repositories";

const service = createGenerationPresetService(
	DrizzleGenerationPresetRepository,
);
const os = implement(generationPresetsContract).use(async ({ next }) => {
	try {
		return await next();
	} catch (error) {
		if (error instanceof ResourceNotFoundError)
			throw new ORPCError("NOT_FOUND", { cause: error });
		throw error;
	}
});
export const generationPresetsRouter = os.router({
	list: os.list.handler(({ input }) => service.list(input)),
	get: os.get.handler(({ input }) => service.get(input.id)),
	create: os.create.handler(({ input }) => service.create(input)),
	update: os.update.handler(({ input }) =>
		service.update(input.id, input.data),
	),
	duplicate: os.duplicate.handler(({ input }) =>
		service.duplicate(input.id, input.name),
	),
	delete: os.delete.handler(({ input }) => service.delete(input.id)),
});
