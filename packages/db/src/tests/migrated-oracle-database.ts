/// <reference types="node" />

import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { relations } from "../relations";

const migrationsFolder = fileURLToPath(
	new URL("../../../../apps/server/drizzle/", import.meta.url),
);

export async function createMigratedOracleDatabase() {
	const client = new PGlite({ extensions: { vector } });
	const database = drizzle({ client, relations });
	try {
		await migrate(database, { migrationsFolder });
		return { client, database };
	} catch (error) {
		await client.close();
		throw error;
	}
}
