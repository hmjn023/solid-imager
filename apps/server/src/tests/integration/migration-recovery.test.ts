import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { relations } from "@solid-imager/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { it, expect } from "vitest";
import { createPglite } from "@solid-imager/backend/db/pglite";
import { MIGRATIONS_DIR } from "../paths";
import { oldSchema, rehearse, seed, snapshot } from "../rehearsal/migration";

async function restore(archive: Blob) {
	const restored = createPglite(undefined, archive);
	try {
		return await snapshot(drizzle({ client: restored, relations }));
	} finally {
		await restored.close();
	}
}

it("migrates legacy jobs before archiving and retains both completed and pending work", async () => {
	const root = await mkdtemp(join(tmpdir(), "migration-"));
	const client = createPglite();
	try {
		const db = drizzle({ client, relations });
		await migrate(db, { migrationsFolder: await oldSchema(root) });
		await seed(db, root);
		const before = await snapshot(db);
		expect(before.jobs).toHaveLength(3);
		await rehearse(
			db,
			() => migrate(db, { migrationsFolder: MIGRATIONS_DIR }),
			before,
		);
		const archive = await client.dumpDataDir("none");
		expect(await restore(archive)).toEqual(before);
	} finally {
		await client.close();
		await rm(root, { recursive: true, force: true });
	}
}, 60000);
