import * as ark from "../../validation";

/** Existing file and suggested alternative name when an upload conflicts. */
export const conflictSchema = ark.object({
	existingFile: ark.string(),
	suggestedName: ark.string(),
});
export type Conflict = ark.Output<typeof conflictSchema>;

// Base schema definition for shared fields
const baseUploadFields = {
	description: ark.string().optional(),
	// Allow valid URL or empty string (which acts as "no URL")
	sourceUrl: ark.url("Invalid URL format").or(ark.literal("")).optional(),
};

/** UI form values; an empty source URL means no source URL. */
export const uploadMediaFormSchema = ark.object({
	description: ark.string(),
	// Allow valid URL or empty string (which acts as "no URL")
	sourceUrl: ark.url("Invalid URL format").or(ark.literal("")),
	filename: ark.string().min(1, "Filename is required"),
	overwrite: ark.boolean(),
	autoIncrement: ark.boolean(),
});
export type UploadMediaFormData = ark.Output<typeof uploadMediaFormSchema>;

/**
 * FormData fields for upload. Boolean options are true only when their
 * stringified value equals `true` case-insensitively; an empty source URL is allowed.
 */
export const uploadMediaRequestSchema = ark.object({
	...baseUploadFields,
	filename: ark.string().optional(),
	autoIncrement: ark
		.preprocess((val) => String(val).toLowerCase() === "true", ark.boolean())
		.optional(),
	overwrite: ark
		.preprocess((val) => String(val).toLowerCase() === "true", ark.boolean())
		.optional(),
});
export type UploadMediaRequest = ark.Output<typeof uploadMediaRequestSchema>;

export const uploadResponseSchema = ark.object({
	success: ark.boolean(),
	filePath: ark.string(),
	conflict: conflictSchema.optional(),
});
export type UploadResponse = ark.Output<typeof uploadResponseSchema>;
