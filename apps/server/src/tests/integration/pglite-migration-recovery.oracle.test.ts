import { migrateSavedBatches } from "@solid-imager/backend/services/ai-batch-targets";
import { lockPgliteDirectory } from "@solid-imager/backend/db/pglite-lock";
import { execFile } from "node:child_process";
import {
	cp,
	mkdir,
	mkdtemp,
	rename,
	rm,
	symlink,
	truncate,
	writeFile,
	readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { medias } from "@solid-imager/db/schema";
import { createRepositories, relations } from "@solid-imager/db";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createPglite } from "@solid-imager/backend/db/pglite";
import { checkPgliteRuntime } from "@solid-imager/backend/db/pglite-check";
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
}, 30000);
afterAll(async () => {
	if (root) await rm(root, { recursive: true, force: true });
});

it("rejects an older PostgreSQL directory before opening it and releases its lock", async () => {
	const dir = join(root, "postgres18");
	await mkdir(dir);
	await writeFile(join(dir, "PG_VERSION"), "18\n");
	expect(() => createPglite(dir)).toThrow("PostgreSQL 19");
	expect(await readdir(dir)).toEqual(["PG_VERSION"]);
});

function cli(dir: string, args = ["run", "db:migrate"]) {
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
	owns: [
		"packages/backend/src/db/pglite.ts#createPglite",
		"apps/server/scripts/migrate.ts",
	],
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
				await migrateSavedBatches(db);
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
				'import {lockPgliteDirectory} from "@solid-imager/backend/db/pglite-lock";lockPgliteDirectory(process.env.PGLITE_DATA_DIR);process.kill(process.pid,"SIGKILL")',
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

const LOCK_LOCATION = "pglite-directory-identity";
oracleProperty({
	id: LOCK_LOCATION,
	law: {
		statement:
			"A live lock belongs to the database directory even if the same directory is reached through a different parent.",
		authority: "#957",
		limits:
			"Rename the locked directory to give it another absolute path without privileged mounts. Only lock operations run during the rename.",
	},
	owns: ["packages/backend/src/db/pglite-lock.ts#lockPgliteDirectory"],
	histories: {
		arbitrary: fc.boolean(),
		runs: 2,
		fixedSeeds: [619],
		fixed: [{ name: "different parent", history: true }],
	},
	model: () => true,
	driver: async (moved, observe) => {
		const folder = await mkdtemp(join(root, "mount-"));
		const dir = join(folder, "db");
		const alias = moved ? join(folder, "other", "db") : dir;
		await mkdir(join(folder, "other"));
		const release = lockPgliteDirectory(dir);
		try {
			if (moved) await rename(dir, alias);
			try {
				const second = lockPgliteDirectory(alias);
				second();
				observe("blocked", false);
			} catch (error) {
				if (
					!(error instanceof Error) ||
					!error.message.includes("already in use")
				)
					throw error;
				observe("blocked", true);
			}
		} finally {
			if (moved) await rename(alias, dir);
			release();
		}
	},
	check: (moved, trace, model) =>
		differs(moved ? "alias" : "same", LOCK_LOCATION, trace[0]?.value, model) ??
		pass,
	calibrations: [
		{
			name: "independent locks",
			law: LOCK_LOCATION,
			history: { fixed: "different parent" },
			corrupt: (trace) => trace.map((entry) => ({ ...entry, value: false })),
		},
	],
});

// Reuse a dedicated in-memory catalog. Roll back every injected fault.
let catalog: ReturnType<typeof createPglite>;
beforeAll(async () => {
	catalog = createPglite();
	await migrate(drizzle({ client: catalog }), {
		migrationsFolder: MIGRATIONS_DIR,
	});
}, 30000);
afterAll(async () => {
	await catalog?.close();
});
const INDEX_LAW = "required-job-unique-indexes";
const INDEX_NAMES = [
	"uq_jobs_active_media_work",
	"uq_jobs_active_vector",
	"uq_jobs_batch_tagging_item",
	"uq_jobs_active_thumbnail",
	"uq_jobs_active_tag_dictionary_refresh",
	"uq_jobs_import_media_step",
];
oracleProperty({
	id: INDEX_LAW,
	timeout: 60000,
	law: {
		statement:
			"All required unique indexes must be valid and belong to jobs before startup.",
		authority: "#957",
		limits:
			"Only disposable PGlite copies. Invalid catalog state is simulated in a rolled-back transaction.",
	},
	owns: ["packages/backend/src/db/pglite-check.ts#checkPgliteRuntime"],
	histories: {
		arbitrary: fc.record({
			index: fc.constantFrom(...INDEX_NAMES),
			fault: fc.constantFrom("missing", "invalid", "nonunique", "wrong-table"),
		}),
		runs: 2,
		fixedSeeds: [619],
		fixed: [
			{
				name: "missing vector",
				history: { index: INDEX_NAMES[1], fault: "missing" },
			},
			{
				name: "missing batch",
				history: { index: INDEX_NAMES[2], fault: "missing" },
			},
			{ name: "invalid", history: { index: INDEX_NAMES[0], fault: "invalid" } },
			{
				name: "nonunique",
				history: { index: INDEX_NAMES[0], fault: "nonunique" },
			},
			{
				name: "wrong table",
				history: { index: INDEX_NAMES[0], fault: "wrong-table" },
			},
		],
	},
	model: () => true,
	driver: async ({ index, fault }, observe) => {
		const client = catalog;
		await checkPgliteRuntime(client);
		await client.exec("BEGIN");
		try {
			if (fault === "invalid")
				await client.query(
					"UPDATE pg_index SET indisvalid=false WHERE indexrelid=$1::regclass",
					[index],
				);
			else {
				await client.exec("DROP INDEX " + index);
				if (fault === "nonunique")
					await client.exec("CREATE INDEX " + index + " ON jobs(id)");
				if (fault === "wrong-table")
					await client.exec("CREATE UNIQUE INDEX " + index + " ON media(id)");
			}
			let refused = false;
			try {
				await checkPgliteRuntime(client);
			} catch (error) {
				if (!(error instanceof Error) || !error.message.includes(index))
					throw error;
				refused = true;
			}
			observe("refused", refused);
		} finally {
			await client.exec("ROLLBACK");
		}
	},
	check: (history, trace, model) =>
		differs(history.fault, INDEX_LAW, trace[0]?.value, model) ?? pass,
	calibrations: [
		{
			name: "ignored index",
			law: INDEX_LAW,
			history: { fixed: "missing vector" },
			corrupt: (trace) => trace.map((entry) => ({ ...entry, value: false })),
		},
	],
});

it("restores completed and delayed media tasks after upgrading and reopening PGlite", async () => {
	const { dir } = await fixture();
	await cli(dir);
	async function readStates(initialize: boolean) {
		const client = createPglite(dir);
		try {
			const db = drizzle({ client, relations });
			const repo = createRepositories(() => db, console).mediaProcessing;
			const [media] = await db
				.select({ id: medias.id })
				.from(medias)
				.orderBy(medias.id)
				.limit(1);
			if (initialize) {
				const { backfillMediaPage } =
					await import("@solid-imager/backend/services/media-state-service");
				const { defaultAppConfig } = await import("@solid-imager/core/config");
				const context = { db, config: defaultAppConfig, repo };
				await backfillMediaPage([media.id], () => true, context);
				const inventory = await repo.list(media.id);
				expect(inventory.some((row) => row.input.task.kind === "ccip")).toBe(
					true,
				);
				expect(inventory.every((row) => row.status === "unverified")).toBe(
					true,
				);
				await backfillMediaPage([media.id], () => true, context);
				expect(await repo.list(media.id)).toEqual(inventory);
				await repo.request(media.id, {
					kind: "metadata",
					schemaVersion: 1,
					positiveNodeTypes: [],
					negativeKeywords: [],
					negativeTags: [],
				});
				await repo.request(media.id, {
					kind: "thumbnail",
					schemaVersion: 1,
					directory: "thumb",
					size: 256,
					quality: 85,
				});
				const metadata = await repo.claim(["metadata"]);
				const thumbnail = await repo.claim(["thumbnail"]);
				if (!metadata || !thumbnail) throw new Error("Expected two claims");
				expect(await repo.complete(metadata, async () => {})).toBe(true);
				expect(await repo.fail(thumbnail, "transient", true)).toBe(true);
			}
			return await repo.list(media.id);
		} finally {
			await client.close();
		}
	}
	const before = await readStates(true);
	expect(before.map((row) => row.status)).toEqual(
		expect.arrayContaining(["pending", "ready", "unverified"]),
	);
	expect(await readStates(false)).toEqual(before);
}, 30000);

it("backfills duplicate and malformed private import inputs once across upgrades", async () => {
	const { dir } = await fixture();
	const owner = createPglite(dir);
	try {
		await owner.exec(`insert into jobs(type,payload) values
 ('import_request','{"targetUrl":"https://example.org/a","cookies":["private"]}'),
 ('import_request','{"targetUrl":"https://example.org/a","cookies":["private"]}'),
 ('import_request','"legacy"'), ('import_request',null)`);
	} finally {
		await owner.close();
	}
	await cli(dir);
	await cli(dir);
	const reopened = createPglite(dir);
	try {
		const db = drizzle({ client: reopened, relations });
		const { auditImportRequests } = await import("@solid-imager/db");
		expect(await auditImportRequests(db)).toEqual({
			missing: 0,
			extra: 0,
			changed: 0,
		});
		expect(
			(await reopened.query("select id from import_requests")).rows,
		).toHaveLength(4);
	} finally {
		await reopened.close();
	}
}, 30000);

it("inventories existing crop vectors once without scheduling inference or importing full-image vectors", async () => {
	const { dir, folder } = await fixture();
	const previous = join(folder, "before-region-processing");
	await cp(MIGRATIONS_DIR, previous, {
		recursive: true,
		filter: (path) =>
			!path.endsWith("_region_processing_states") &&
			!path.endsWith("_media_publications"),
	});
	const client = createPglite(dir);
	const id = crypto.randomUUID();
	try {
		await migrate(drizzle({ client }), { migrationsFolder: previous });
		await client.query(
			`insert into media_regions(id,media_id,kind,state,x,y,width,height,source_modified_at)
 select $1,media_id,'manual','registered',0,0,1,1,source_modified_at from media_regions where kind='full' limit 1`,
			[id],
		);
		await client.query(
			`insert into region_image_embeddings(region_id,model,version,embedding,media_modified_at,extracted_at)
 select $1,'legacy',1,embedding,media_modified_at,now() from ccip_embeddings limit 1`,
			[id],
		);
		await client.query(
			`insert into ccip_embeddings(region_id,model,embedding_version,embedding,media_modified_at,extracted_at)
 select $1,'legacy',1,embedding,media_modified_at,now() from ccip_embeddings limit 1`,
			[id],
		);
	} finally {
		await client.close();
	}
	await cli(dir);
	await cli(dir);
	const reopened = createPglite(dir);
	try {
		await checkPgliteRuntime(reopened);
		const { rows } = await reopened.query(
			"select region_id,task_kind,status,available_at from region_processing_states order by task_kind",
		);
		expect(rows).toEqual(
			["ccip", "gemma2"].map((task_kind) => ({
				region_id: id,
				task_kind,
				status: "unverified",
				available_at: null,
			})),
		);
	} finally {
		await reopened.close();
	}
}, 30000);

it.each(["batch_runs", "batch_items", "batch_dispatch_runs"])(
	"rejects a missing %s partition before opening the runtime",
	async (name) => {
		await catalog.exec("BEGIN");
		try {
			await catalog.exec(
				`ALTER TABLE ${name} RENAME TO missing_batch_partition`,
			);
			await expect(checkPgliteRuntime(catalog)).rejects.toThrow("out of date");
		} finally {
			await catalog.exec("ROLLBACK");
		}
		await checkPgliteRuntime(catalog);
	},
);

it("reopens an upgraded PGlite after retirement and restores the legacy queue without losing work", async () => {
	const { dir } = await fixture();
	await cli(dir);
	const cutover = (family: string, action: string, epoch: number) =>
		cli(dir, [
			"scripts/run-cutover.ts",
			family,
			action,
			"--writers-stopped",
			String(epoch),
		]);
	await cutover("runtime", "prepare", 0);
	await cutover("imports", "activate", 0);
	await cutover("runtime", "activate", 1);
	await cutover("runtime", "retire", 2);
	const client = createPglite(dir);
	try {
		await checkPgliteRuntime(client);
		await client.exec(
			"BEGIN; CREATE OR REPLACE VIEW active_runs AS SELECT * FROM retired_jobs",
		);
		try {
			await expect(checkPgliteRuntime(client)).rejects.toThrow(
				"Inconsistent retired jobs authority",
			);
		} finally {
			await client.exec("ROLLBACK");
		}
		const db = drizzle({ client, relations });
		const repo = createRepositories(() => db, console).job;
		await migrateSavedBatches(db);
		const [job] = await repo.claimPending(1);
		expect(job.type).toBe("auto_tagging");
		await repo.finishAttempt(
			job.id,
			job.attemptCount ?? 1,
			{ status: "completed", result: null },
			job.claimToken,
		);
		await expect(client.query("select id from public.jobs")).rejects.toThrow();
		expect(
			(await client.query("select id from public.retired_jobs")).rows,
		).toHaveLength(0);
	} finally {
		await client.close();
	}
	await cutover("runtime", "rollback", 3);
	await cutover("imports", "rollback", 1);
	const restored = createPglite(dir);
	try {
		await checkPgliteRuntime(restored);
		expect(
			(
				await restored.query(
					"select id from jobs where type='auto_tagging' and status='completed'",
				)
			).rows,
		).toHaveLength(2);
		expect(
			(
				await restored.query(
					"select id from legacy_run_archive where family='runtime'",
				)
			).rows,
		).toHaveLength(3);
	} finally {
		await restored.close();
	}
}, 60000);
