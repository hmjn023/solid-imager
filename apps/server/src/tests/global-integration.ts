import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { TestProject } from "vitest/node";
import { createPglite } from "@solid-imager/backend/db/pglite";
import { MIGRATIONS_DIR } from "./paths";

declare module "vitest" {
	interface ProvidedContext {
		integrationDir: string;
	}
}

// Migrate once per run. Each isolated file loads its own writable in-memory copy.
export default async function setup(project: TestProject) {
	const directory = await mkdtemp(path.join(tmpdir(), "solid-imager-tests-"));
	const snapshotPath = path.join(directory, "db.tar");
	const cleanup = () => rm(directory, { recursive: true, force: true });
	try {
		const client = createPglite();
		try {
			await migrate(drizzle({ client }), { migrationsFolder: MIGRATIONS_DIR });
			const snapshot = await client.dumpDataDir("none");
			await writeFile(snapshotPath, snapshot.stream());
		} finally {
			await client.close();
		}
		project.provide("integrationDir", directory);
		project.vitest.provide("pgliteSnapshot", snapshotPath);
		return cleanup;
	} catch (error) {
		await cleanup();
		throw error;
	}
}
