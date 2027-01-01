import "../../ark.config";
import { type } from "arktype";
import { uuidSchema } from "../shared/primitives";
import { generationPresetData } from "./schemas";

const image = type({ sourceId: uuidSchema, mediaId: uuidSchema });
export const generationSettings = type({
	presets: generationPresetData.merge({ id: uuidSchema }).array(),
	positive: "string",
	negative: "string",
	useLoras: "boolean",
	useReferences: "boolean",
	"excludePresetReferences?": "boolean",
	references: image.array(),
	seed: type("number.integer & number.safe >= 0").or(/^\d+$/),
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
export const generationOutput = type({
	artifactId: "string >= 1",
	node: "string",
	row: "number | null",
	batch: "number | null",
	positive: "string | null",
	negative: "string | null",
	seed: "string | null",
});
export const generationRecord = type({
	id: uuidSchema,
	promptId: "string >= 1",
	snapshot: generationSnapshot,
	output: generationOutput,
});
export type GenerationRecord = typeof generationRecord.infer;
export const generationHistory = generationRecord.merge(image);
export type GenerationHistory = typeof generationHistory.infer;
