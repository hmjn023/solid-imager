import * as ark from "../../validation";

export const UuidSchema = ark.uuid();
export type UUID = ark.Output<typeof UuidSchema>;

/** Extensible shared configuration; unknown top-level fields are retained. */
export const appConfigSchema = ark
	.object({
		server: ark
			.object({
				port: ark.number().optional(),
				host: ark.string().optional(),
			})
			.optional(),
		media: ark
			.object({
				supportedFormats: ark.array(ark.string()).optional(),
				thumbnailSizes: ark.array(ark.number()).optional(),
				cacheDirectory: ark.string().optional(),
				autoGenerate: ark.boolean().optional(),
				maxConcurrentJobs: ark.number().optional(),
			})
			.optional(),
		upload: ark
			.object({
				maxFileSize: ark.number().optional(),
				allowOverwrite: ark.boolean().optional(),
			})
			.optional(),
	})
	.loose(); // Allow for future expansion
export type AppConfig = ark.Output<typeof appConfigSchema>;

/** Extensible search options with date strings coerced to Date values. */
export const searchOptionsSchema = ark
	.object({
		tags: ark.array(ark.string()).optional(),
		filename: ark.string().optional(),
		dateRange: ark
			.object({
				from: ark.coerce.date().optional(),
				to: ark.coerce.date().optional(),
			})
			.optional(),
	})
	.loose(); // Allow for future expansion
export type SearchOptions = ark.Output<typeof searchOptionsSchema>;

export const importDataSchema = ark.object({
	url: ark.string().optional(),
	file: ark.unknown().optional(), // File type is complex, using ark.unknown() for now
	data: ark.unknown().optional(), // Using ark.unknown() for direct data payload
});
export type ImportData = ark.Output<typeof importDataSchema>;

/** User input that may contain a password and should be handled as sensitive data. */
export const userDataSchema = ark.object({
	name: ark.string(),
	email: ark.email(),
	password: ark.string().optional(),
});
export type UserData = ark.Output<typeof userDataSchema>;

export const collectionDataSchema = ark.object({
	userId: ark.uuid(),
	// Assuming UUID for userId
	name: ark.string(),
	description: ark.string().optional(),
});
export type CollectionData = ark.Output<typeof collectionDataSchema>;
