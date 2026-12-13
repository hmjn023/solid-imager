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
	return dataDir ? new PGlite(dataDir, options) : new PGlite(options);
}
