import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as ark from "@solid-imager/core/validation";

// Define ArkType schemas for connection details
const PgliteConnectionDetailsSchema = ark.object({
	path: ark.string().optional(),
	inMemory: ark.boolean().default(false),
});

const DockerComposePostgresConnectionDetailsSchema = ark.object({
	host: ark.string(),
	port: ark.number().int().positive(),
	user: ark.string(),
	password: ark.string(),
	database: ark.string(),
});

// Define ArkType schema for the overall database configuration
const DatabaseConfigSchema = ark.discriminatedUnion("databaseType", [
	ark.object({
		databaseType: ark.literal("pglite"),
		pglite: PgliteConnectionDetailsSchema,
	}),
	ark.object({
		databaseType: ark.literal("docker-compose-postgres"),
		dockerComposePostgres: DockerComposePostgresConnectionDetailsSchema,
	}),
]);

export type DatabaseConfig = ark.Output<typeof DatabaseConfigSchema>;
export type PgliteConnectionDetails = ark.Output<
	typeof PgliteConnectionDetailsSchema
>;
export type DockerComposePostgresConnectionDetails = ark.Output<
	typeof DockerComposePostgresConnectionDetailsSchema
>;

const CONFIG_FILE_NAME = "db.config.json";

export function loadDatabaseConfig(
	configPath: string = process.cwd(),
): DatabaseConfig {
	const fullPath = join(configPath, CONFIG_FILE_NAME);
	try {
		const configFileContent = readFileSync(fullPath, "utf-8");
		const config: unknown = JSON.parse(configFileContent);
		return DatabaseConfigSchema.parse(config);
	} catch (error) {
		if (error instanceof ark.ValidationError) {
			throw new Error("Invalid database configuration file format.");
		}
		if (error instanceof Error && "code" in error && error.code === "ENOENT") {
			throw new Error(
				`Database configuration file not found: ${CONFIG_FILE_NAME}.`,
			);
		}
		throw new Error("Failed to load database configuration.");
	}
}
