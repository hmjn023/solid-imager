import { execFile } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { expect, afterAll } from "vitest";
import { oldSchema, seed, snapshot } from "../rehearsal/migration";
import { relations } from "@solid-imager/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createPglite } from "@solid-imager/backend/db/pglite";
import { checkPgliteRuntime } from "@solid-imager/backend/db/pglite-check";
import { MIGRATIONS_DIR } from "../paths";
const run = promisify(execFile);
export function cli(dir: string, args = ["run", "db:migrate"]) {
	return run("bun", args, {
		cwd: dirname(MIGRATIONS_DIR),
		env: {
			...process.env,
			LOG_LEVEL: "silent",
			DB_HOST: "pglite",
			PGLITE_DATA_DIR: dir,
		},
		timeout: 20000,
	});
}

// Every test file owns a separate template. Each case mutates a private copy.
export function legacyDatabase() {
	let root: string;
	let template: string;
	let indexPath: string;
	let expected: Awaited<ReturnType<typeof snapshot>>;
	async function prepare() {
		root = await mkdtemp(join(tmpdir(), "pglite-upgrade-"));
		template = join(root, "legacy");
		const client = createPglite(template);
		try {
			const db = drizzle({ client, relations });
			await migrate(db, { migrationsFolder: await oldSchema(root) });
			await seed(db, root);
			expect(() => createPglite(template)).toThrow("already in use");
			expected = await snapshot(db);
			expect(expected.jobs).toHaveLength(3);
			indexPath = (
				await client.query<{ path: string }>(
					"select pg_relation_filepath('jobs_pkey') as path",
				)
			).rows[0].path;
			await expect(checkPgliteRuntime(client)).rejects.toThrow("out of date");
		} finally {
			await client.close();
		}
	}
	afterAll(async () => {
		if (root) await rm(root, { recursive: true, force: true });
	});
	async function fixture() {
		const folder = await mkdtemp(join(root, "case-"));
		const dir = join(folder, "db");
		await cp(template, dir, { recursive: true });
		return { dir, folder };
	}

	return {
		prepare,
		fixture,
		get root() {
			return root;
		},
		get expected() {
			return expected;
		},
		get indexPath() {
			return indexPath;
		},
	};
}
