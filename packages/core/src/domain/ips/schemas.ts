import "../../ark.config";
import { type } from "arktype";
import { coercedDateSchema, uuidSchema } from "../shared/primitives";

/**
 * IPs Domain Validation Schemas
 * Extracted from src/lib/schemas.ts during architecture reorganization
 * Note: No IP-specific schemas found in original schemas.ts
 * This file serves as a placeholder for future IP domain schemas
 */

export const newIpSchema = type({
	name: "string >= 1",
	"description?": "string",
	"source?": "string",
});

export const updateIpSchema = newIpSchema.partial();

export type NewIp = typeof newIpSchema.infer;
export type UpdateIp = typeof updateIpSchema.infer;

export const ipSchema = type({
	id: uuidSchema,
	name: "string",
	description: "string | null",
	source: "string",
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
	"mediaCount?": "0 <= number.integer <= 9007199254740991",
});

export type Ip = typeof ipSchema.infer;
