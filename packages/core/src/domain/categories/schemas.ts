import "../../ark.config";
import { type } from "arktype";
import { uuidSchema } from "../shared/primitives";

/**
 * Categories Domain Validation Schemas
 * Extracted from src/lib/schemas.ts during architecture reorganization
 * Note: No category-specific schemas found in original schemas.ts
 * This file serves as a placeholder for future category domain schemas
 */

export const newCategorySchema = type({
	name: "string >= 1",
	"description?": "string",
	"color?": "string",
	"parentId?": uuidSchema,
});

export const updateCategorySchema = newCategorySchema.partial();

export type NewCategory = typeof newCategorySchema.infer;
export type UpdateCategory = typeof updateCategorySchema.infer;
