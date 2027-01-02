import {
	coverFields,
	coverRequestFields,
	validateCoverPage,
} from "../media/entity-covers";
import "../../ark.config";
import { type } from "arktype";
import { coercedDateSchema, uuidSchema } from "../shared/primitives";

/** Clustering parameters; minimum samples cannot exceed the neighbor count. */
export const startCharacterClusteringSchema = type({
	neighbors: "2 <= number.integer <= 256 = 64",
	minClusterSize: "2 <= number.integer <= 10000 = 5",
	minSamples: "1 <= number.integer <= 256 = 3",
	selectionMethod: "'eom' | 'leaf' = 'leaf'",
}).narrow(
	(value, ctx) =>
		value.minSamples <= value.neighbors ||
		ctx.reject({
			message: "密度の最小サンプル数は近傍数以下にしてください。",
			relativePath: ["minSamples"],
		}),
);
export type StartCharacterClustering =
	typeof startCharacterClusteringSchema.infer;
export * from "./clustering-schemas";

export const newCharacterSchema = type({
	name: "string >= 1",
	"ipIds?": uuidSchema.array(),
	"description?": "string",
	"source?": "string",
});

export const updateCharacterSchema = newCharacterSchema.partial();

export type NewCharacter = typeof newCharacterSchema.infer;
export type UpdateCharacter = typeof updateCharacterSchema.infer;

const characterIpSchema = type({
	id: uuidSchema,
	name: "string",
});

export const characterSchema = type({
	id: uuidSchema,
	name: "string",
	description: "string | null",
	ips: characterIpSchema.array().default(() => []),
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
	"mediaCount?": "0 <= number.integer <= 9007199254740991",
});

export type Character = typeof characterSchema.infer;

export const portraitRequestSchema =
	type(coverRequestFields).narrow(validateCoverPage);
export const characterPortraitSchema = type({
	characterId: uuidSchema,
	...coverFields,
});
export type PortraitRequest = typeof portraitRequestSchema.infer;
export type CharacterPortrait = typeof characterPortraitSchema.infer;
