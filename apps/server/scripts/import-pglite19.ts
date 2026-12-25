import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createPglite } from "../src/infrastructure/db/pglite";

const [dump, destination] = process.argv.slice(2);
if (!dump || !destination || process.argv.length !== 4) {
	throw new Error(
		"Usage: bun scripts/import-pglite19.ts <trusted-dump.sql> <new-directory>",
	);
}
const sql = await readFile(dump, "utf8");
if (!sql.trim()) throw new Error("Empty database dump");
const directory = resolve(destination);
// A failed restore must never overwrite an existing database, even on retry.
await mkdir(directory, { mode: 0o700 });
const db = createPglite(directory);
try {
	await db.exec(sql);
} finally {
	await db.close();
}
console.log(
	"Restored PGlite data. Run db:migrate before switching to",
	directory,
);
