/**
 * Collections Domain Validation Schemas
 */

import * as ark from "../../validation";

export const newCollectionSchema = ark.object({
	name: ark.string().min(1, "Collection name is required"),
	description: ark.string().optional(),
	userId: ark.uuid(),
});

export const updateCollectionSchema = ark.object({
	name: ark.string().min(1, "Collection name is required").optional(),
	description: ark.string().optional(),
});

export type NewCollection = ark.Output<typeof newCollectionSchema>;
export type UpdateCollection = ark.Output<typeof updateCollectionSchema>;

export const collectionSchema = ark.object({
	id: ark.uuid(),
	userId: ark.uuid(),
	name: ark.string(),
	description: ark.string().nullable(),
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
});

export type Collection = ark.Output<typeof collectionSchema>;

/** Association between a collection and media, with an optional display order. */
export const collectionItemSchema = ark.object({
	collectionId: ark.uuid(),
	mediaId: ark.uuid(),
	displayOrder: ark.number().int().optional(),
});

export type CollectionItem = ark.Output<typeof collectionItemSchema>;

export const newCollectionItemSchema = ark.object({
	mediaId: ark.uuid(),
	displayOrder: ark.number().int().optional(),
});

export type NewCollectionItem = ark.Output<typeof newCollectionItemSchema>;
