import "../../ark.config";
import { type } from "arktype";
import { toFormDataBoolean } from "../shared/primitives";

/** Existing file and suggested alternative name when an upload conflicts. */
export const conflictSchema = type({
	existingFile: "string",
	suggestedName: "string",
});
export type Conflict = typeof conflictSchema.infer;

const optionalFormDataBooleanSchema = type("unknown")
	.pipe((value) => (value === undefined ? undefined : toFormDataBoolean(value)))
	.to("boolean | undefined")
	.configure({ jsonSchema: { type: "boolean" } });

/** UI form values; an empty source URL means no source URL. */
export const uploadMediaFormSchema = type({
	description: "string",
	// Allow valid URL or empty string (which acts as "no URL")
	sourceUrl: type("string.url | ''").message("Invalid URL format"),
	filename: type.string.atLeastLength(1, "Filename is required"),
	overwrite: "boolean",
	autoIncrement: "boolean",
});
export type UploadMediaFormData = typeof uploadMediaFormSchema.infer;

/**
 * FormData fields for upload. Boolean options are true only when their
 * stringified value equals `true` case-insensitively; an empty source URL is allowed.
 */
export const uploadMediaRequestSchema = type({
	"description?": "string",
	// Allow valid URL or empty string (which acts as "no URL")
	"sourceUrl?": type("string.url | '' | undefined").message(
		"Invalid URL format",
	),
	"filename?": "string",
	"autoIncrement?": optionalFormDataBooleanSchema,
	"overwrite?": optionalFormDataBooleanSchema,
});
export type UploadMediaRequest = typeof uploadMediaRequestSchema.infer;

export const uploadResponseSchema = type({
	success: "boolean",
	filePath: "string",
	"conflict?": conflictSchema,
});
export type UploadResponse = typeof uploadResponseSchema.infer;
