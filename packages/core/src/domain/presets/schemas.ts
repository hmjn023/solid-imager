import "../../ark.config";
import { type } from "arktype";
import { searchGroupSchema } from "../search/criteria";
import { mediaSortSchema } from "../search/sort";
import { coercedDateSchema } from "../shared/primitives";

const presetNameSchema = type.string.atLeastLength(1, "Name is required");

// Preset schemas
/** Saved search condition and optional mode and ordering settings. */
export const presetSchema = type({
	id: "number.integer & number.safe",
	name: presetNameSchema,
	// The database stores JSONB, so we validate it against the structure.
	value: searchGroupSchema,
	"sort?": mediaSortSchema,
	"order?": "'asc' | 'desc'",
	"mode?": "'simple' | 'pro'",
	createdAt: coercedDateSchema,
});

export type Preset = typeof presetSchema.infer;

export const createPresetRequestSchema = type({
	name: presetNameSchema,
	value: searchGroupSchema,
	"sort?": mediaSortSchema,
	"order?": "'asc' | 'desc'",
	"mode?": "'simple' | 'pro'",
});

export type CreatePresetRequest = typeof createPresetRequestSchema.infer;

export const updatePresetRequestSchema = type({
	"name?": presetNameSchema,
	"value?": searchGroupSchema,
	"sort?": mediaSortSchema,
	"order?": "'asc' | 'desc'",
	"mode?": "'simple' | 'pro'",
});

export type UpdatePresetRequest = typeof updatePresetRequestSchema.infer;
