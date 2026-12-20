import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lockPgliteDirectory } from "./pglite-lock";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";

/**
 * Creates a PGlite client with the same pgvector extension that PostgreSQL
 * uses in production. Migrations still run `CREATE EXTENSION vector`; passing
 * the extension here makes that SQL available in every local/test runtime.
 */
export function createPglite(dataDir?: string, loadDataDir?: Blob): PGlite {
	const options = { loadDataDir, extensions: { vector, pg_trgm } };
	if (!dataDir) return new PGlite(options);
	if (dataDir.startsWith("memory://")) return new PGlite(dataDir, options);
	// PGlite strips this prefix before resolving a Node filesystem path.
	const directory = dataDir.replace(/^file:\/\//, "");
	const release = lockPgliteDirectory(directory);
	try {
		// PostgreSQL major versions cannot share a physical data directory.
		const versionFile = join(directory, "PG_VERSION");
		if (
			existsSync(versionFile) &&
			readFileSync(versionFile, "utf8").trim() !== "19"
		) {
			throw new Error(
				"PGlite requires PostgreSQL 19 data. Preserve this directory and migrate a copy using the PGlite upgrade instructions in docs/development.md.",
			);
		}
		const client = new PGlite(dataDir, options);
		const close = client.close.bind(client);
		client.close = async () => {
			await close();
			release();
		};
		return client;
	} catch (error) {
		release();
		throw error;
	}
}
