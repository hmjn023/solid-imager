import { ResourceNotFoundError } from "@solid-imager/core/errors";
import {
	generationPresetData,
	type GenerationPresetData,
	type GenerationPresetRepository,
} from "@solid-imager/core/generation-presets";

export function createGenerationPresetService(
	repo: GenerationPresetRepository,
) {
	async function get(id: string) {
		const preset = await repo.get(id);
		if (!preset) throw new ResourceNotFoundError("GenerationPreset", id);
		return preset;
	}
	return {
		list: repo.list.bind(repo),
		get,
		create: repo.create.bind(repo),
		async update(id: string, data: GenerationPresetData) {
			const updated = await repo.update(id, data);
			if (!updated) throw new ResourceNotFoundError("GenerationPreset", id);
			return updated;
		},
		async duplicate(id: string, name: string) {
			const original = await get(id);
			return repo.create(generationPresetData.assert({ ...original, name }));
		},
		async delete(id: string) {
			if (!(await repo.delete(id)))
				throw new ResourceNotFoundError("GenerationPreset", id);
			return { success: true };
		},
	};
}
