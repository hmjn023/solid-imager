import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import {
	createRepositories,
	findLatestCcipJob,
	relations,
} from "@solid-imager/db";
import {
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	EMBEDDING_GEMMA_DIMENSIONS,
} from "@solid-imager/core/search";
import { PostgresEmbeddingStore } from "../src/infrastructure/ai/postgres-embedding-store";
import { jobs, medias, mediaSources, mediaTags } from "@solid-imager/db/schema";
import { drizzle } from "drizzle-orm/bun-sql";
import { migrate } from "drizzle-orm/bun-sql/migrator";
import { copyBackupMediaTags } from "../src/infrastructure/db/backup-media-tags";
import { MIGRATIONS_DIR } from "../src/tests/paths";
import {
	oldSchema,
	rehearse,
	seed,
	snapshot,
} from "../src/tests/rehearsal/migration";

// Never accept a connection URL, data directory or cluster name from the caller.
const root = await mkdtemp(join(tmpdir(), "si-pg18-"));
const data = join(root, "pgdata");
const password = randomUUID();
const port = String(20000 + Math.floor(Math.random() * 30000));
const env = {
	PATH: process.env.PATH,
	LC_ALL: "C",
	PGUSER: "postgres",
	PGPASSWORD: password,
	PGHOST: "127.0.0.1",
	PGPORT: port,
};
function run(tool: string, ...args: string[]) {
	return execFileSync(tool, args, { env, encoding: "utf8", timeout: 60000 });
}
const control = (...args: string[]) =>
	run("pg_ctl", "-D", data, "-w", "-t", "30", ...args);
function start() {
	control("start", "-l", join(root, "postgres.log"));
	assert.equal(
		run("psql", "-XAt", "-d", "postgres", "-c", "show data_directory").trim(),
		data,
	);
}
function url(name = "postgres") {
	return `postgres://postgres:${password}@127.0.0.1:${port}/${name}`;
}
function connect(name = "postgres") {
	const client = new SQL(url(name), { max: 1, connectionTimeout: 5 });
	const db = drizzle({ client, relations, jit: true });
	const { job } = createRepositories(() => db, console);
	return { client, db, job };
}

async function verifyResult(
	client: SQL,
	id: string,
	actual: unknown,
	expected: unknown,
) {
	const [row] = await client<
		{ kind: string | null }[]
	>`select jsonb_typeof(result) as kind from jobs where id=${id}`;
	assert.equal(row.kind, expected === null ? null : "object");
	assert.deepEqual(actual, expected);
}

async function resultTypes() {
	const { client, db, job } = connect();
	try {
		await db.delete(jobs);
		for (const result of [false, 0, "literal", null, { saved: true }, [1, 2]]) {
			const { id } = await job.create({ type: "processMedia" });
			const [claimed] = await job.claimPending(1);
			assert.equal(claimed.id, id);
			assert.equal(
				await job.finishAttempt(id, 1, { status: "completed", result }),
				"completed",
			);
			assert.deepEqual((await job.findById(id))?.result, result);
		}
		console.log("JSON scalar, object and array round trips passed");
	} finally {
		await client.close();
	}
}

async function migration() {
	const { client, db } = connect();
	try {
		await migrate(db, { migrationsFolder: await oldSchema(root) });
		const link = await seed(db, root);
		const before = await snapshot(db);
		const dump = join(root, "before.dump");
		run("pg_dump", "-Fc", "-f", dump, "postgres");
		const blocker = connect();
		try {
			await client`SET lock_timeout = '250ms'`;
			await blocker.client.begin(async (tx) => {
				await tx`LOCK TABLE jobs IN ACCESS SHARE MODE`;
				await assert.rejects(
					migrate(db, { migrationsFolder: MIGRATIONS_DIR }),
					(error: Error) =>
						error.message.includes("SET LOGGED") &&
						error.cause instanceof Error &&
						"errno" in error.cause &&
						error.cause.errno === "55P03",
				);
			});
			assert.deepEqual(await snapshot(db), before);
			const [state] = await client<
				{ relpersistence: string }[]
			>`SELECT relpersistence FROM pg_class WHERE oid='jobs'::regclass`;
			assert.equal(state.relpersistence, "u");
			console.log("SET LOGGED lock timeout rolled back without losing jobs");
		} finally {
			await blocker.client.close();
			await client`SET lock_timeout = '5s'`;
		}
		await rehearse(
			db,
			() => migrate(db, { migrationsFolder: MIGRATIONS_DIR }),
			before,
		);
		run("createdb", "rollback");
		run("pg_restore", "-e", "-d", "rollback", dump);
		const restored = connect("rollback");
		try {
			assert.deepEqual(await snapshot(restored.db), before);
		} finally {
			await restored.client.close();
		}
		await db.delete(mediaTags);
		await assert.rejects(
			client.begin(async (tx) => {
				await copyBackupMediaTags(tx, [link]);
				throw new Error("interrupted after COPY");
			}),
			/interrupted after COPY/,
		);
		assert.deepEqual(await db.select().from(mediaTags), []);
		for (let i = 0; i < 2; i++)
			await client.begin((tx) =>
				copyBackupMediaTags(tx, [link, { ...link, source: "later" }]),
			);
		assert.deepEqual(await db.select().from(mediaTags), [link]);
		console.log(
			"migration rollback, pg_dump restore, COPY rollback and retry passed",
		);
	} finally {
		await client.close();
	}
}

async function compete() {
	const a = connect(),
		b = connect();
	try {
		await a.db.delete(jobs);
		const request = { type: "tag_dictionary_refresh" };
		const results = await Promise.all([
			a.job.createIfUnique(request),
			b.job.createIfUnique(request),
		]);
		assert.equal(results.filter(Boolean).length, 1);
		// Hold a real row lock and wait for SKIP LOCKED to return before releasing it.
		await a.client.begin(async (tx) => {
			await tx`select id from jobs for update`;
			assert.deepEqual(await b.job.claimPending(1), []);
		});
		const [first, second] = await Promise.all([
			a.job.claimPending(1),
			b.job.claimPending(1),
		]);
		const claims = [...first, ...second];
		assert.equal(claims.length, 1);
		const { id } = claims[0];
		const parentId = randomUUID();
		await assert.rejects(
			a.job.createBatch(
				{ type: "bulk_tagging_parent", id: parentId, status: "in_progress" },
				{ id, type: "auto_tagging" },
			),
			(error: Error) =>
				error.cause instanceof Error &&
				"errno" in error.cause &&
				error.cause.errno === "23505",
		);
		assert.equal(await b.job.findById(parentId), null);
		await Promise.all([
			a.job.requestCancellation(id),
			b.job.finishAttempt(id, 1, {
				status: "completed",
				result: { saved: true },
			}),
		]);
		const [row] = await a.db.select().from(jobs);
		assert.ok(row.status === "cancelled" || row.status === "completed");
		await verifyResult(
			a.client,
			id,
			row.result,
			row.status === "cancelled" ? null : { saved: true },
		);
		console.log(
			"parallel admission, claim, batch rollback and cancellation passed",
		);
	} finally {
		await Promise.all([a.client.close(), b.client.close()]);
	}
}

async function vectorAdmission() {
	const a = connect(),
		b = connect();
	try {
		await a.db.delete(jobs);
		const [media] = await a.db
			.select({ mediaId: medias.id, mediaSourceId: medias.mediaSourceId })
			.from(medias)
			.limit(1);
		for (const type of ["extract_ccip_vector", "extract_embedding_vector"]) {
			const request = {
				type,
				mediaSourceId: media.mediaSourceId,
				payload: { mediaId: media.mediaId },
			};
			const [first, second] = await Promise.all([
				a.job.create(request),
				b.job.create({
					...request,
					payload: { ...request.payload, force: false },
				}),
			]);
			assert.equal(first.id, second.id);
			assert.equal((await a.job.claimPending(1))[0].id, first.id);
			assert.equal(await b.job.createIfUnique(request), null);
			const [before] = await a.client<
				{ stamp: string }[]
			>`SELECT updated_at::text AS stamp FROM jobs WHERE id=${first.id}`;
			assert.equal((await b.job.create(request)).id, first.id);
			const [after] = await a.client<
				{ stamp: string }[]
			>`SELECT updated_at::text AS stamp FROM jobs WHERE id=${first.id}`;
			assert.equal(before.stamp, after.stamp);
			if (type === "extract_embedding_vector") {
				const oldStore = new PostgresEmbeddingStore(a.db);
				const newStore = new PostgresEmbeddingStore(b.db);
				const old = {
					id: first.id,
					attemptCount: 1,
					mediaSourceId: media.mediaSourceId,
				};
				const [row] = await a.db
					.select({ modifiedAt: medias.modifiedAt })
					.from(medias)
					.limit(1);
				const vector = Array.from(
					{ length: EMBEDDING_GEMMA_DIMENSIONS },
					(_, i) => (i === 0 ? 1 : 0),
				);
				const record = {
					mediaId: media.mediaId,
					mediaModifiedAt: row.modifiedAt,
					model: EMBEDDING_GEMMA_MODEL,
					version: EMBEDDING_GEMMA_VERSION,
					vector,
				};
				await b.job.requeueStaleInProgress(new Date(Date.now() + 60000));
				const [next] = await b.job.claimPending(1);
				assert.equal(next.attemptCount, 2);
				await Promise.all([
					newStore.upsert(record, { ...old, attemptCount: 2 }),
					assert.rejects(
						oldStore.upsert({ ...record, vector: vector.map((v) => -v) }, old),
						/Vector job no longer current/,
					),
				]);
				assert.equal((await oldStore.get(media.mediaId))?.vector[0], 1);
				await a.client`UPDATE media SET modified_at=modified_at+interval '1 microsecond' WHERE id=${media.mediaId}`;
				await assert.rejects(
					newStore.upsert(record, { ...old, attemptCount: 2 }),
					/Vector job no longer current/,
				);
				console.log(
					"reclaimed vector output and sub-millisecond stale write rejection passed",
				);
			}
			await a.client`UPDATE media SET modified_at=modified_at+interval '1 microsecond' WHERE id=${media.mediaId}`;
			const concurrent = await Promise.all([
				a.job.createIfUnique(request),
				b.job.createIfUnique(request),
			]);
			assert.equal(concurrent.filter(Boolean).length, 1);
			assert.equal((await a.db.select().from(jobs)).length, 2);
			await a.db.delete(jobs);
		}
		console.log(
			"concurrent vector admission, unchanged heartbeat and microsecond revisions passed",
		);
	} finally {
		await Promise.all([a.client.close(), b.client.close()]);
	}
}

async function ccipBatch() {
	const a = connect(),
		b = connect();
	try {
		await a.db.delete(jobs);
		const [source] = await a.db
			.select({ id: mediaSources.id })
			.from(mediaSources)
			.limit(1);
		const parent = await a.job.create({
			type: "batch_ccip_parent",
			status: "in_progress",
			payload: { total: 3, processed: 0, failed: 0 },
		});
		const request = {
			type: "extract_ccip_vector",
			parentId: parent.id,
			mediaSourceId: source.id,
		};
		const target = randomUUID();
		const mixed = await a.job.create({
			...request,
			payload: { mediaIds: [randomUUID(), target] },
		});
		const success = await b.job.create({
			...request,
			payload: { mediaIds: [randomUUID()] },
		});
		assert.equal(
			(await findLatestCcipJob(b.db, source.id, target))?.id,
			mixed.id,
		);
		assert.equal((await a.job.claimPending(2)).length, 2);
		await Promise.all([
			a.job.recordBatchChildOutcome(parent.id, mixed.id, 1, 1, 1),
			b.job.recordBatchChildOutcome(parent.id, success.id, 1, 1, 0),
		]);
		await a.job.recordBatchChildOutcome(parent.id, mixed.id, 1, 1, 1);
		await Promise.all([
			a.job.finishAttempt(mixed.id, 1, {
				status: "failed",
				error: "partial failure",
			}),
			b.job.finishAttempt(success.id, 1, { status: "completed", result: null }),
		]);
		const final = await b.job.findById(parent.id);
		assert.equal(final?.status, "failed");
		assert.deepEqual(final.payload, { total: 3, processed: 2, failed: 1 });
		console.log(
			"CCIP member lookup, parallel outcomes and aggregate completion passed",
		);
	} finally {
		await Promise.all([a.client.close(), b.client.close()]);
	}
}

async function interruptWorker(phase: "before" | "after") {
	const { client, db, job } = connect();
	try {
		await db.delete(jobs);
		await client`create table if not exists committed_output(id uuid primary key)`;
		const { id } = await job.create({ type: "processMedia" });
		const worker = Bun.spawn(
			[
				process.execPath,
				join(import.meta.dir, "../src/tests/rehearsal/interrupted-worker.ts"),
				phase,
				data,
			],
			{
				stdin: Buffer.from(url()),
				stdout: "pipe",
				stderr: "inherit",
				timeout: 15000,
			},
		);
		try {
			const { value } = await worker.stdout.getReader().read();
			assert.equal(new TextDecoder().decode(value).trim(), id);
		} finally {
			worker.kill("SIGKILL");
			await worker.exited;
		}
		assert.equal(
			(
				await client<
					{ id: string }[]
				>`select * from committed_output where id=${id}`
			).length,
			phase === "after" ? 1 : 0,
		);
		await job.requeueStaleInProgress(new Date(Date.now() + 60000));
		const [next] = await job.claimPending(1);
		assert.equal(next.id, id);
		assert.equal(next.attemptCount, 2);
		assert.equal(
			await job.finishAttempt(id, 1, { status: "completed", result: "old" }),
			null,
		);
		assert.equal(
			await job.finishAttempt(id, 2, {
				status: "completed",
				result: { attempt: 2 },
			}),
			"completed",
		);
		await verifyResult(client, id, (await job.findById(id))?.result, {
			attempt: 2,
		});
		console.log("worker killed", phase, "output: reclaimed attempt 2");
	} finally {
		await client.close();
	}
}

async function crash() {
	const { client, db, job } = connect();
	let id: string;
	try {
		await db.delete(jobs);

		const [table] = await client<
			{ relpersistence: string }[]
		>`select relpersistence from pg_class where oid='jobs'::regclass`;
		console.log("jobs persistence", table.relpersistence);
		assert.equal(table.relpersistence, "p");
		id = (await job.create({ type: "processMedia" })).id;
		await job.claimPending(1);
		await client`create table if not exists committed_output(id uuid primary key)`;
		await client`insert into committed_output values (${id})`;
	} finally {
		await client.close();
	}
	control("stop", "-m", "immediate");
	start();
	const fresh = connect();
	try {
		assert.equal(
			(
				await fresh.client<
					{ id: string }[]
				>`select * from committed_output where id=${id}`
			).length,
			1,
		);
		const row = await fresh.job.findById(id);
		assert.ok(row, "committed job disappeared after immediate shutdown");
		assert.equal(row.status, "in_progress");
		await fresh.job.requeueStaleInProgress(new Date(Date.now() + 60000));
		const [claimed] = await fresh.job.claimPending(1);
		assert.equal(claimed.id, id);
		assert.equal(claimed.attemptCount, 2);
		assert.equal(
			await fresh.job.finishAttempt(id, 1, {
				status: "failed",
				error: "stale",
			}),
			null,
		);
	} finally {
		await fresh.client.close();
	}
}

try {
	assert.match(run("postgres", "--version"), /PostgreSQL\) 18\./);
	await writeFile(join(root, "password"), password + "\n", { mode: 0o600 });
	run(
		"initdb",
		"-D",
		data,
		"-U",
		"postgres",
		"--auth=scram-sha-256",
		"--pwfile=" + join(root, "password"),
		"--locale=C",
		"-E",
		"UTF8",
	);
	const extensions = process.env.TEST_PGVECTOR_PREFIX;
	if (extensions) assert.match(extensions, /^\/[\w./-]+$/);
	await appendFile(
		join(data, "postgresql.conf"),
		`\nlisten_addresses='127.0.0.1'
port=${port}
unix_socket_directories=''
statement_timeout='15s'
${
	extensions
		? `extension_control_path='${extensions}/share/postgresql:$system'
dynamic_library_path='${extensions}/lib/postgresql:$libdir'`
		: ""
}\n`,
	);
	start();
	await migration();
	await compete();
	await vectorAdmission();
	await ccipBatch();
	await resultTypes();
	await interruptWorker("before");
	await interruptWorker("after");
	await crash();
	console.log("durable recovery and stale attempt rejection passed");
} finally {
	if (await Bun.file(join(data, "postmaster.pid")).exists())
		control("stop", "-m", "fast");
	await rm(root, { recursive: true, force: true });
}
