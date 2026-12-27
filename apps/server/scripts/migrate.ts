import { join } from "node:path";
import { migratePglite } from "@solid-imager/backend/migrate";
import { readPostgresConfig } from "@solid-imager/backend/db/postgres-config";

if (readPostgresConfig().host === "pglite") {
	if (process.argv.length > 2)
		throw new Error(
			"PGlite db:migrate takes no arguments. Set PGLITE_DATA_DIR to select the database.",
		);
	await migratePglite(
		process.env.PGLITE_DATA_DIR || "./.data/pglite",
		join(import.meta.dirname, "../drizzle"),
	);
	console.log("PGlite migrations applied and database closed.");
} else {
	const proc = Bun.spawn(["drizzle-kit", "migrate", ...process.argv.slice(2)], {
		stdin: "inherit",
		stdout: "inherit",
		stderr: "inherit",
	});
	process.exitCode = await proc.exited;
}
