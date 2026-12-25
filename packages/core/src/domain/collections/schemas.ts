import "../../ark.config";
import { type } from "arktype";
import { coercedDateSchema, uuidSchema } from "../shared/primitives";

/**
 * Collections Domain Validation Schemas
 */

const collectionNameSchema = type.string.atLeastLength(
	1,
	"Collection name is required",
);

export const newCollectionSchema = type({
	name: collectionNameSchema,
	"description?": "string",
	userId: uuidSchema,
});

export const updateCollectionSchema = type({
	"name?": collectionNameSchema,
	"description?": "string",
});

export type NewCollection = typeof newCollectionSchema.infer;
export type UpdateCollection = typeof updateCollectionSchema.infer;

export const collectionSchema = type({
	id: uuidSchema,
	userId: uuidSchema,
	name: "string",
	description: "string | null",
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
});

export type Collection = typeof collectionSchema.infer;

/** Association between a collection and media, with an optional display order. */
export const collectionItemSchema = type({
	collectionId: uuidSchema,
	mediaId: uuidSchema,
	"displayOrder?": "number.integer & number.safe",
});

export type CollectionItem = typeof collectionItemSchema.infer;

export const newCollectionItemSchema = type({
	mediaId: uuidSchema,
	"displayOrder?": "number.integer & number.safe",
});

export type NewCollectionItem = typeof newCollectionItemSchema.infer;
