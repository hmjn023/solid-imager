import "../../ark.config";
import { type } from "arktype";
import {
	isSafeRecord,
	strictDateSchema,
	toDate,
	uuidSchema,
} from "./primitives";

const optionalCoercedDateSchema = type("unknown")
	.pipe((value) => (value === undefined ? undefined : toDate(value)))
	.to(strictDateSchema.or("undefined"))
	.configure({
		jsonSchema: {
			type: "string",
			format: "date-time",
			"x-native-type": "date",
		},
	});

export const UuidSchema = uuidSchema;
export type UUID = typeof UuidSchema.infer;

/** Extensible shared configuration; unknown top-level fields are retained. */
export const appConfigSchema = type("object")
	.narrow(isSafeRecord)
	.and({
		"+": "ignore",
		"server?": {
			"port?": "number",
			"host?": "string",
		},
		"media?": {
			"supportedFormats?": "string[]",
			"thumbnailSizes?": "number[]",
			"cacheDirectory?": "string",
			"autoGenerate?": "boolean",
			"maxConcurrentJobs?": "number",
		},
		"upload?": {
			"maxFileSize?": "number",
			"allowOverwrite?": "boolean",
		},
	});
export type AppConfig = typeof appConfigSchema.infer;

/** Extensible search options with date strings coerced to Date values. */
export const searchOptionsSchema = type("object")
	.narrow(isSafeRecord)
	.and({
		"+": "ignore",
		"tags?": "string[]",
		"filename?": "string",
		"dateRange?": {
			"from?": optionalCoercedDateSchema,
			"to?": optionalCoercedDateSchema,
		},
	});
export type SearchOptions = typeof searchOptionsSchema.infer;

export const importDataSchema = type({
	"url?": "string",
	"file?": "unknown", // File type is complex, using unknown for now
	"data?": "unknown", // Using unknown for direct data payload
});
export type ImportData = typeof importDataSchema.infer;

/** User input that may contain a password and should be handled as sensitive data. */
export const userDataSchema = type({
	name: "string",
	email: "string.email",
	"password?": "string",
});
export type UserData = typeof userDataSchema.infer;

export const collectionDataSchema = type({
	userId: uuidSchema,
	// Assuming UUID for userId
	name: "string",
	"description?": "string",
});
export type CollectionData = typeof collectionDataSchema.infer;
