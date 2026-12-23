import * as ark from "../../validation";
import { searchGroupSchema } from "../search/criteria";
import { mediaSortSchema } from "../search/sort";

// Preset schemas
/** Saved search condition and optional mode and ordering settings. */
export const presetSchema = ark.object({
	id: ark.number().int(),
	name: ark.string().min(1, "Name is required"),
	// Note: searchGroupSchema is lazy, so we use it directly.
	// The database stores JSONB, so we validate it against the structure.
	value: searchGroupSchema,
	sort: mediaSortSchema.optional(),
	order: ark.enum(["asc", "desc"]).optional(),
	mode: ark.enum(["simple", "pro"]).optional(),
	createdAt: ark.coerce.date(),
});

export type Preset = ark.Output<typeof presetSchema>;

export const createPresetRequestSchema = ark.object({
	name: ark.string().min(1, "Name is required"),
	value: searchGroupSchema,
	sort: mediaSortSchema.optional(),
	order: ark.enum(["asc", "desc"]).optional(),
	mode: ark.enum(["simple", "pro"]).optional(),
});

export type CreatePresetRequest = ark.Output<typeof createPresetRequestSchema>;

export const updatePresetRequestSchema = ark.object({
	name: ark.string().min(1, "Name is required").optional(),
	value: searchGroupSchema.optional(),
	sort: mediaSortSchema.optional(),
	order: ark.enum(["asc", "desc"]).optional(),
	mode: ark.enum(["simple", "pro"]).optional(),
});

export type UpdatePresetRequest = ark.Output<typeof updatePresetRequestSchema>;
