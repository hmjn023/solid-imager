import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { relations } from "@solid-imager/db";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, it, expect } from "vitest";
import { createPglite } from "../../infrastructure/db/pglite";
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

type Data = Awaited<ReturnType<typeof snapshot>>;
let before: Data;
let archived: Data;
beforeAll(async () => {
	const root = await mkdtemp(join(tmpdir(), "migration-"));
	const client = createPglite();
	try {
		const db = drizzle({ client, relations });
		await migrate(db, { migrationsFolder: await oldSchema(root) });
		await seed(db, root);
		before = await snapshot(db);
		archived = await restore(await client.dumpDataDir("none"));
		// Keep the positive control confined to this disposable database.
		await db.execute(sql`alter table jobs set logged`);
		const archive = await client.dumpDataDir("none");
		await rehearse(
			db,
			() => migrate(db, { migrationsFolder: MIGRATIONS_DIR }),
			before,
		);
		expect(await restore(archive)).toEqual(before);
	} finally {
		await client.close();
		await rm(root, { recursive: true, force: true });
	}
}, 60000);

it("preserves media, associations and embeddings across rollback", () => {
	const { jobs, ...other } = before;
	expect(jobs).toHaveLength(3);
	expect(archived).toMatchObject(other);
});
// Only the historical UNLOGGED fixture is expected to violate this law.
it.fails("#619: a legacy data-directory backup must retain accepted work", () => {
	expect(archived.jobs).toEqual(before.jobs);
});
