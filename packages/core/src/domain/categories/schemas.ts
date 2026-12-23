/**
 * Categories Domain Validation Schemas
 * Extracted from src/lib/schemas.ts during architecture reorganization
 * Note: No category-specific schemas found in original schemas.ts
 * This file serves as a placeholder for future category domain schemas
 */

import * as ark from "../../validation";

export const newCategorySchema = ark.object({
	name: ark.string().min(1),
	description: ark.string().optional(),
	color: ark.string().optional(),
	parentId: ark.uuid().optional(),
});

export const updateCategorySchema = newCategorySchema.partial();

export type NewCategory = ark.Output<typeof newCategorySchema>;
export type UpdateCategory = ark.Output<typeof updateCategorySchema>;
