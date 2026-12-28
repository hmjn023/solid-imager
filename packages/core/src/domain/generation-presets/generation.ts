import "../../ark.config";
import { type } from "arktype";
import { uuidSchema } from "../shared/primitives";
import { generationPresetData } from "./schemas";

const image = type({ sourceId: uuidSchema, mediaId: uuidSchema });
export const generationSettings = type({
	presets: generationPresetData
		.merge({ id: uuidSchema })
		.array()
		.atMostLength(5),
	positive: "string",
	negative: "string",
	useLoras: "boolean",
	useReferences: "boolean",
	"excludePresetReferences?": "boolean",
	references: image.array(),
	seed: "number.integer & number.safe >= 0",
	"revision?": "string",
	"row?": "number.integer & number.safe >= 0",
});
export const generationSnapshot = type({
	settings: generationSettings,
	revision: "string",
	model: "string",
	positive: "string",
	negative: "string",
	references: image.array(),
	loras: generationPresetData.get("loras"),
	changes: "string[]",
});
export const preparedGeneration = type({
	id: uuidSchema,
	snapshot: generationSnapshot,
});
export const generationOutput = type({
	artifactId: "string",
	node: "string",
	row: "number | null",
	batch: "number | null",
	positive: "string | null",
	negative: "string | null",
	seed: "string | null",
});
export const generationStatus = type({
	promptId: "string",
	status: "string",
	outputs: generationOutput.array(),
	"error?": "string",
});
export type GenerationSettings = typeof generationSettings.infer;
export type GenerationSnapshot = typeof generationSnapshot.infer;
export type GenerationOutput = typeof generationOutput.infer;

export const generationHistory = preparedGeneration.merge({
	mediaId: uuidSchema,
	sourceId: uuidSchema,
	promptId: "string",
	output: generationOutput,
});
export type GenerationHistory = typeof generationHistory.infer;
