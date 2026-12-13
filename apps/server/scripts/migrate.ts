import { join } from "node:path";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createPglite } from "../src/infrastructure/db/pglite";
import {
	checkPgliteIndexes,
	checkPgliteRuntime,
} from "../src/infrastructure/db/pglite-check";
import { readPostgresConfig } from "../src/infrastructure/db/postgres-config";

if (readPostgresConfig().host === "pglite") {
	if (process.argv.length > 2)
		throw new Error(
			"PGlite db:migrate takes no arguments. Set PGLITE_DATA_DIR to select the database.",
		);
	const client = createPglite(process.env.PGLITE_DATA_DIR || "./.data/pglite");
	try {
		await checkPgliteIndexes(client);
		await migrate(drizzle({ client }), {
			migrationsFolder: join(import.meta.dirname, "../drizzle"),
		});
		await checkPgliteRuntime(client);
	} finally {
		await client.close();
	}
	console.log("PGlite migrations applied and database closed.");
} else {
	const proc = Bun.spawn(["drizzle-kit", "migrate", ...process.argv.slice(2)], {
		stdin: "inherit",
		stdout: "inherit",
		stderr: "inherit",
	});
	process.exitCode = await proc.exited;
}
