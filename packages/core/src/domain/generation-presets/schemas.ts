import "../../ark.config";
import { type } from "arktype";
import { uuidSchema } from "../shared/primitives";

const kind = type.enumerated(
	"character",
	"outfit",
	"style",
	"background",
	"composition",
);
const name = type("string >= 1").matching(/\S/);
const media = type({ sourceId: uuidSchema, mediaId: uuidSchema });
const lora = type({ name, strength: "number", "clipStrength?": "number" });
export const generationPresetData = type({
	name,
	kind,
	"characterId?": uuidSchema,
	"thumbnail?": media,
	positivePrompt: "string",
	negativePrompt: "string",
	loras: lora.array(),
	references: media.array(),
	models: name.array(),
});
export const generationPresetSchema = generationPresetData.merge({
	id: uuidSchema,
	missingReferences: media.array(),
	missingCharacter: "boolean",
});
export const generationPresetFilter = type({
	"kind?": kind,
	"name?": "string",
	"characterId?": uuidSchema,
});
export const duplicateGenerationPreset = type({ id: uuidSchema, name });
export type GenerationPresetData = typeof generationPresetData.infer;
export type GenerationPreset = typeof generationPresetSchema.infer;
export type GenerationPresetFilter = typeof generationPresetFilter.infer;
