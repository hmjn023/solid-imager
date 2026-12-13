import { execFile } from "node:child_process";
import { cp, mkdtemp, rm, symlink, truncate } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { createRepositories, relations } from "@solid-imager/db";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createPglite } from "../../infrastructure/db/pglite";
import { checkPgliteRuntime } from "../../infrastructure/db/pglite-check";
import { MIGRATIONS_DIR } from "../paths";
import { oldSchema, seed, snapshot } from "../rehearsal/migration";

const run = promisify(execFile);
const LAW = "exclusive-pglite-upgrade";
let root: string;
let template: string;
let indexPath: string;
let expected: Awaited<ReturnType<typeof snapshot>>;

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "pglite-upgrade-"));
	template = join(root, "legacy");
	const client = createPglite(template);
	try {
		const db = drizzle({ client, relations });
		await migrate(db, { migrationsFolder: await oldSchema(root) });
		await seed(db, root);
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
}, 30000);
afterAll(async () => {
	if (root) await rm(root, { recursive: true, force: true });
});

function cli(dir: string, args = ["run", "db:migrate"]) {
	return run("bun", args, {
		cwd: dirname(MIGRATIONS_DIR),
		env: { ...process.env, DB_HOST: "pglite", PGLITE_DATA_DIR: dir },
		timeout: 20000,
	});
}
async function fixture() {
	const folder = await mkdtemp(join(root, "case-"));
	const dir = join(folder, "db");
	await cp(template, dir, { recursive: true });
	return { dir, folder };
}

oracleProperty({
	id: LAW,
	timeout: 90000,
	law: {
		statement:
			"Only one process can open a PGlite directory. A refused migration preserves the legacy database. After shutdown and migration, all rows survive reopening and the worker can claim the pending child.",
		authority: "#619",
		limits:
			"Local filesystem, real Bun migration CLI, pre-SET LOGGED schema, one batch and linked media.",
	},
	owns: ["src/infrastructure/db/pglite.ts#createPglite", "scripts/migrate.ts"],
	histories: {
		arbitrary: fc.record({ busy: fc.boolean(), repeat: fc.boolean() }),
		fixedSeeds: [619],
		runs: 2,
		fixed: [
			{ name: "live owner", history: { busy: true, repeat: false } },
			{ name: "reapply", history: { busy: false, repeat: true } },
		],
	},
	model: ({ busy }) => ({
		refused: busy,
		unchanged: true,
		claim: "auto_tagging",
		remaining: 0,
	}),
	driver: async ({ busy, repeat }, observe) => {
		const { dir, folder } = await fixture();
		try {
			let refused = false;
			if (busy) {
				const owner = createPglite(dir);
				try {
					const db = drizzle({ client: owner, relations });
					expect(await snapshot(db)).toEqual(expected);
					const alias = join(folder, "alias");
					await symlink(dir, alias, "junction");
					await expect(cli("file://" + alias)).rejects.toMatchObject({
						stderr: expect.stringContaining("already in use"),
					});
					refused = true;
					expect(await snapshot(db)).toEqual(expected);
				} finally {
					await owner.close();
				}
			}
			await cli(dir);
			if (repeat) await cli(dir);
			const client = createPglite(dir);
			try {
				await checkPgliteRuntime(client);
				const db = drizzle({ client, relations });
				const repo = createRepositories(() => db, console).job;
				const actual = await snapshot(db);
				const [job] = await repo.claimPending(1);
				observe("restart", {
					refused,
					unchanged: JSON.stringify(actual) === JSON.stringify(expected),
					claim: job?.type,
					remaining: (await repo.peekPendingTypes())?.length,
				});
			} finally {
				await client.close();
			}
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
	},
	check: (history, trace, model) =>
		differs(
			history.busy ? "concurrent" : "offline",
			LAW,
			trace[0]?.value,
			model,
		) ?? pass,
	calibrations: [
		{
			name: "lost legacy rows",
			law: LAW,
			history: { fixed: "live owner" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: {
						refused: true,
						unchanged: false,
						claim: "auto_tagging",
						remaining: 0,
					},
				})),
		},
	],
});

it("refuses a truncated legacy jobs index before rewriting the table", async () => {
	const { dir } = await fixture();
	expect(indexPath).toMatch(/^base\/\d+\/\d+$/);
	await truncate(join(dir, indexPath), 0);
	await expect(cli(dir)).rejects.toMatchObject({
		stderr: expect.stringContaining("jobs_pkey"),
	});
	const db = createPglite(dir);
	try {
		await expect(checkPgliteRuntime(db)).rejects.toThrow("jobs_pkey");
		expect(
			(
				await db.query(
					"select relpersistence from pg_class where oid='jobs'::regclass",
				)
			).rows,
		).toEqual([{ relpersistence: "u" }]);
	} finally {
		await db.close();
	}
}, 30000);

it.skipIf(process.platform === "win32")(
	"reclaims a lock after its owning process was killed",
	async () => {
		const { dir } = await fixture();
		await expect(
			cli(dir, [
				"-e",
				'import {lockPgliteDirectory} from "./src/infrastructure/db/pglite-lock";lockPgliteDirectory(process.env.PGLITE_DATA_DIR);process.kill(process.pid,"SIGKILL")',
			]),
		).rejects.toMatchObject({ signal: "SIGKILL" });
		await cli(dir);
	},
	30000,
);

it("rolls back an on-disk upgrade with duplicate work and releases the lock", async () => {
	const { dir } = await fixture();
	const owner = createPglite(dir);
	try {
		await owner.exec(`insert into jobs(type,parent_id,status,payload)
 select type,parent_id,status,payload from jobs where status='pending'`);
	} finally {
		await owner.close();
	}
	await expect(cli(dir)).rejects.toMatchObject({
		stderr: expect.stringContaining("uq_jobs_batch_tagging_item"),
	});
	const reopened = createPglite(dir);
	try {
		expect(
			(await reopened.query("select count(*)::int as count from jobs")).rows,
		).toEqual([{ count: 4 }]);
		expect(
			(await reopened.query("select count(*)::int as count from media")).rows,
		).toEqual([{ count: 1 }]);
		expect(
			(
				await reopened.query(
					"select relpersistence from pg_class where oid='jobs'::regclass",
				)
			).rows,
		).toEqual([{ relpersistence: "u" }]);
	} finally {
		await reopened.close();
	}
}, 30000);
