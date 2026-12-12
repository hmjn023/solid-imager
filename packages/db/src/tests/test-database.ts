/// <reference types="node" />

import { openAsBlob } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { inject } from "vitest";
import { relations } from "../relations";

declare module "vitest" {
	interface ProvidedContext {
		pgliteSnapshot?: string;
	}
}

const migrationsFolder = fileURLToPath(
	new URL("../../../../apps/server/drizzle/", import.meta.url),
);

/** Standalone unit and DB runs also work without the integration project's snapshot. */
export async function createTestDatabase() {
	const snapshot = inject("pgliteSnapshot");
	const client = new PGlite({
		extensions: { vector, pg_trgm },
		loadDataDir: snapshot ? await openAsBlob(snapshot) : undefined,
	});
	const database = drizzle({ client, relations });
	try {
		if (snapshot) await client.waitReady;
		else await migrate(database, { migrationsFolder });
		return { client, database };
	} catch (error) {
		await client.close();
		throw error;
	}
}
