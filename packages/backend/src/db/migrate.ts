import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createPglite } from "./pglite";
import { checkPgliteIndexes, checkPgliteRuntime } from "./pglite-check";

/** Hosts explicitly migrate before starting the backend and acquiring its DB lock. */
export async function migratePglite(
	directory: string,
	migrationsFolder: string,
) {
	const client = createPglite(directory);
	try {
		await checkPgliteIndexes(client);
		await migrate(drizzle({ client }), { migrationsFolder });
		await checkPgliteRuntime(client);
	} finally {
		await client.close();
	}
}
