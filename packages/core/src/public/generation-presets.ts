import type {
	GenerationPreset,
	GenerationPresetData,
	GenerationPresetFilter,
} from "../domain/generation-presets/schemas";
export * from "../domain/generation-presets/schemas";
export type GenerationPresetRepository = {
	list(filter: GenerationPresetFilter): Promise<GenerationPreset[]>;
	get(id: string): Promise<GenerationPreset | null>;
	create(data: GenerationPresetData): Promise<GenerationPreset>;
	update(
		id: string,
		data: GenerationPresetData,
	): Promise<GenerationPreset | null>;
	delete(id: string): Promise<boolean>;
};
export * from "../domain/generation-presets/generation";
export { workflowSchema, isUiGraph } from "../domain/tags/schemas";
