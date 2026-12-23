/**
 * Characters Domain Validation Schemas
 * Extracted from src/lib/schemas.ts during architecture reorganization
 * Note: No character-specific schemas found in original schemas.ts
 * This file serves as a placeholder for future character domain schemas
 */

import * as ark from "../../validation";

/** Clustering parameters; minimum samples cannot exceed the neighbor count. */
export const startCharacterClusteringSchema = ark
	.object({
		neighbors: ark.number().int().min(2).max(256).default(64),
		minClusterSize: ark.number().int().min(2).max(10000).default(5),
		minSamples: ark.number().int().min(1).max(256).default(3),
		selectionMethod: ark.enum(["eom", "leaf"]).default("leaf"),
	})
	.refine((value) => value.minSamples <= value.neighbors, {
		error: "密度の最小サンプル数は近傍数以下にしてください。",
		path: ["minSamples"],
	});
export type StartCharacterClustering = ark.Output<
	typeof startCharacterClusteringSchema
>;
export * from "./clustering-schemas";

export const newCharacterSchema = ark.object({
	name: ark.string().min(1),
	ipIds: ark.array(ark.uuid()).optional(),
	description: ark.string().optional(),
	source: ark.string().optional(),
});

export const updateCharacterSchema = newCharacterSchema.partial();

export type NewCharacter = ark.Output<typeof newCharacterSchema>;
export type UpdateCharacter = ark.Output<typeof updateCharacterSchema>;

export const characterSchema = ark.object({
	id: ark.uuid(),
	name: ark.string(),
	description: ark.string().nullable(),
	ips: ark
		.array(ark.object({ id: ark.uuid(), name: ark.string() }))
		.default([]),
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
	mediaCount: ark.number().int().nonnegative().optional(),
});

export type Character = ark.Output<typeof characterSchema>;
