/**
 * IPs Domain Validation Schemas
 * Extracted from src/lib/schemas.ts during architecture reorganization
 * Note: No IP-specific schemas found in original schemas.ts
 * This file serves as a placeholder for future IP domain schemas
 */

import * as ark from "../../validation";

export const newIpSchema = ark.object({
	name: ark.string().min(1),
	description: ark.string().optional(),
	source: ark.string().optional(),
});

export const updateIpSchema = newIpSchema.partial();

export type NewIp = ark.Output<typeof newIpSchema>;
export type UpdateIp = ark.Output<typeof updateIpSchema>;

export const ipSchema = ark.object({
	id: ark.uuid(),
	name: ark.string(),
	description: ark.string().nullable(),
	source: ark.string(),
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
	mediaCount: ark.number().int().nonnegative().optional(),
});

export type Ip = ark.Output<typeof ipSchema>;
