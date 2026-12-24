import "@solid-imager/core/ark-config";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type } from "arktype";

// Define ArkType schemas for connection details
const PgliteConnectionDetailsSchema = type({
	"path?": "string",
	inMemory: "boolean = false",
});

const DockerComposePostgresConnectionDetailsSchema = type({
	host: "string",
	port: "1 <= number.integer <= 9007199254740991",
	user: "string",
	password: "string",
	database: "string",
});

// Define ArkType schema for the overall database configuration
const DatabaseConfigSchema = type({
	databaseType: "'pglite'",
	pglite: PgliteConnectionDetailsSchema,
}).or({
	databaseType: "'docker-compose-postgres'",
	dockerComposePostgres: DockerComposePostgresConnectionDetailsSchema,
});

export type DatabaseConfig = typeof DatabaseConfigSchema.infer;
export type PgliteConnectionDetails =
	typeof PgliteConnectionDetailsSchema.infer;
export type DockerComposePostgresConnectionDetails =
	typeof DockerComposePostgresConnectionDetailsSchema.infer;

const CONFIG_FILE_NAME = "db.config.json";

export function loadDatabaseConfig(
	configPath: string = process.cwd(),
): DatabaseConfig {
	const fullPath = join(configPath, CONFIG_FILE_NAME);
	try {
		const configFileContent = readFileSync(fullPath, "utf-8");
		const config: unknown = JSON.parse(configFileContent);
		return DatabaseConfigSchema.assert(config);
	} catch (error) {
		if (
			error instanceof type.errors ||
			(error instanceof Error && error.name === "TraversalError")
		) {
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
