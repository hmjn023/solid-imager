import { auditRuns } from "../src/infrastructure/jobs/run-audit";
import { queueFixedBatch } from "../src/infrastructure/services/ai-batch-targets";
import { importWorkOwner } from "@solid-imager/core/jobs";
import { and, eq, sql } from "drizzle-orm";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFile, statfs, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import {
	auditImportRequests,
	claimSourceSync,
	renewSourceSync,
	heartbeatRegionVector,
	finishSourceSync,
	recordSourceChange,
	switchRuntime,
	switchImports,
	inspectRuntime,
	activeRuns,
	requireJobTransaction,
	createImportBatch,
	createFixedMediaBatch,
	retryStandaloneRun,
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
import { recordDetections, requestRegionVector,claimRegionVector,completeRegionVector } from "@solid-imager/db";
import { legacyJobs as jobs } from "@solid-imager/db/migrations";
import { mediaRegions, regionProcessingStates, medias, mediaSources, mediaTags } from "@solid-imager/db/schema";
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
	const { job, mediaProcessing } = createRepositories(() => db, console);
	return { client, db, job, mediaProcessing };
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
				await job.finishAttempt(
					id,
					1,
					{ status: "completed", result },
					claimed.claimToken,
				),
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
		const [image] = await db
			.select({
				id: medias.id,
				modifiedAt: medias.modifiedAt,
				mediaSourceId: medias.mediaSourceId,
				filePath: medias.filePath,
				exactModifiedAt: sql<string>`${medias.modifiedAt}::text`,
			})
			.from(medias)
			.limit(1);
		const regionSource = {
			...image,
			mediaId: image.id,
			width: 100,
			height: 100,
			revision: "fixture",
		};
		const detect = () =>
			recordDetections(
				db,
				regionSource,
				[
					{
						label: "person",
						score: 0.99,
						bbox: { x1: 20, y1: 0, x2: 100, y2: 100 },
					},
				],
				"fixture",
				"1",
			);
		const [left, right] = await Promise.all([detect(), detect()]);
		assert.deepEqual(left, right);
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
			b.job.finishAttempt(
				id,
				1,
				{
					status: "completed",
					result: { saved: true },
				},
				claims[0].claimToken,
			),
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

async function leases() {
	const a = connect(),
		b = connect();
	try {
		await a.db.delete(jobs);
		await a.client`SET TIME ZONE 'Asia/Tokyo'`;
		await b.client`SET TIME ZONE 'America/Los_Angeles'`;
		const { id } = await a.job.create({ type: "processMedia" });
		const [first] = await a.job.claimPending(1);
		assert.ok(first.claimToken);
		assert.ok(first.leaseExpiresAt);
		await b.client`update jobs set updated_at=timestamp '1970-01-01' where id=${id}`;
		assert.equal(await b.job.requeueStaleInProgress(), 0);
		assert.equal(await b.job.renewLease(id, 1, first.claimToken), true);
		const [row] = await a.client<
			{ valid: boolean }[]
		>`select lease_expires_at between clock_timestamp()+interval '59 minutes' and clock_timestamp()+interval '61 minutes' as valid from jobs where id=${id}`;
		assert.equal(row.valid, true);
		// Hold a pure row lock until the waiting heartbeat has passed its deadline.
		await a.client`update jobs set lease_expires_at=clock_timestamp()+interval '4 seconds' where id=${id}`;
		const [connection] = await b.client<
			{ pid: number }[]
		>`SELECT pg_backend_pid() AS pid`;
		let heartbeat: Promise<boolean> | undefined;
		await a.client.begin(async (tx) => {
			await tx`SELECT id FROM jobs WHERE id=${id} FOR UPDATE`;
			heartbeat = b.job.renewLease(id, 1, first.claimToken);
			for (;;) {
				const [blocked] = await tx<
					{ blocked: boolean }[]
				>`SELECT pg_backend_pid()=ANY(pg_blocking_pids(${connection.pid}::int)) AS blocked`;
				const [state] = await tx<
					{ remaining: number }[]
				>`select extract(epoch from lease_expires_at-clock_timestamp())::float8 as remaining from jobs where id=${id}`;
				assert.ok(
					state.remaining > 0,
					"heartbeat did not block before lease deadline",
				);
				if (blocked.blocked) {
					await tx`SELECT pg_sleep(${state.remaining}::float8)`;
					break;
				}
				await Bun.sleep(10);
			}
		});
		assert.equal(await heartbeat, false);
		await a.client`update jobs set lease_expires_at=clock_timestamp(), updated_at=timestamp '2099-01-01' where id=${id}`;
		assert.equal(await a.job.renewLease(id, 1, first.claimToken), false);
		assert.equal(
			await b.job.finishAttempt(
				id,
				1,
				{ status: "failed", error: "expired" },
				first.claimToken,
			),
			null,
		);
		const counts = await Promise.all([
			a.job.requeueStaleInProgress(),
			b.job.requeueStaleInProgress(),
		]);
		assert.equal(counts[0] + counts[1], 1);
		const [next] = await b.job.claimPending(1);
		assert.notEqual(next.claimToken, first.claimToken);
		assert.equal(await a.job.renewLease(id, 2, first.claimToken), false);
		assert.equal(
			await a.job.finishAttempt(
				id,
				2,
				{ status: "completed", result: null },
				first.claimToken,
			),
			null,
		);
		assert.equal(
			await b.job.finishAttempt(
				id,
				2,
				{ status: "completed", result: null },
				next.claimToken,
			),
			"completed",
		);
		console.log(
			"database clock, concurrent lease recovery and stale token rejection passed",
		);
	} finally {
		await Promise.all([a.client.close(), b.client.close()]);
	}
}

async function retrySchedule() {
	const a = connect(),
		b = connect();
	try {
		await a.db.delete(jobs);
		await b.client`SET TIME ZONE 'America/Los_Angeles'`;
		const request = {
			type: "tag_dictionary_refresh",
			payload: { trigger: "manual" },
		};
		const { id } = await a.job.create(request);
		const [first] = await a.job.claimPending(1);
		const outcome = {
			status: "failed",
			error: "temporary",
			retryable: true,
		} as const;
		// Both potential winners start from the same deterministic random stream.
		await a.client`select setseed(0.619)`;
		const [sample] = await a.client<
			{ delay: number }[]
		>`select 5*(1+random()) as delay`;
		await a.client`select setseed(0.619)`;
		await b.client`select setseed(0.619)`;
		const results = await Promise.all(
			[a, b].map(({ job }) =>
				job.finishAttempt(id, 1, outcome, first.claimToken),
			),
		);
		assert.ok(results.includes(null) && results.includes("pending"));
		const [row] = await a.client<
			{ valid: boolean }[]
		>`select (abs(extract(epoch from (available_at - (updated_at at time zone 'UTC')))::float8 - ${sample.delay}::float8) < 0.01 and retry_count=1 and claim_token is null and lease_expires_at is null) as valid from jobs where id=${id}`;
		assert.equal(row.valid, true);
		assert.equal(await b.job.renewLease(id, 1, first.claimToken), false);
		assert.equal(await b.job.createIfUnique(request), null);
		assert.deepEqual(await b.job.claimPending(1), []);
		await b.client`update jobs set available_at=clock_timestamp()-interval '1 second' where id=${id}`;
		const claimed = (
			await Promise.all([a.job.claimPending(1), b.job.claimPending(1)])
		).flat();
		assert.equal(claimed.length, 1);
		const [next] = claimed;
		assert.equal(next.attemptCount, 2);
		assert.equal(next.availableAt, null);
		assert.equal(
			await a.job.finishAttempt(id, 2, outcome, first.claimToken),
			null,
		);
		await b.job.requestCancellation(id);
		assert.equal(
			await a.job.finishAttempt(id, 2, outcome, next.claimToken),
			"cancelled",
		);
		assert.equal((await b.job.findById(id))?.retryCount, 1);
		console.log(
			"concurrent retry scheduling, deadline, claim and cancellation passed",
		);
	} finally {
		await Promise.all([a.client.close(), b.client.close()]);
	}
}

async function importReceiptMirror() {
	const a = connect(),
		b = connect();
	try {
		const [receipt] = await a.db
			.insert(jobs)
			.values({
				type: "import_request",
				payload: { targetUrl: "https://example.org/image.png" },
			})
			.returning();
		const pending = and(eq(jobs.id, receipt.id), eq(jobs.status, "pending"));
		const [approved, cancelled] = await Promise.all([
			a.db
				.update(jobs)
				.set({ status: "completed", result: { status: "submitted" } })
				.where(pending)
				.returning({ id: jobs.id }),
			b.db.delete(jobs).where(pending).returning({ id: jobs.id }),
		]);
		assert.equal(approved.length + cancelled.length, 1);
		assert.deepEqual(await auditImportRequests(a.db), {
			missing: 0,
			extra: 0,
			changed: 0,
		});
		await a.db.delete(jobs).where(eq(jobs.id, receipt.id));
		assert.deepEqual(await auditImportRequests(b.db), {
			missing: 0,
			extra: 0,
			changed: 0,
		});
		console.log(
			"concurrent import approval/cancellation and shadow reconciliation passed",
		);
	} finally {
		await Promise.all([a.client.close(), b.client.close()]);
	}
}

async function importCancellationOrder() {
	const a = connect(),
		b = connect();
	try {
		await a.db.delete(jobs);
		const [media] = await a.db
			.select({ mediaId: medias.id, mediaSourceId: medias.mediaSourceId })
			.from(medias)
			.limit(1);
		const parent = await a.db.transaction((tx) =>
			createImportBatch(tx, media.mediaSourceId, [
				{
					label: "fixture",
					mediaId: media.mediaId,
					work: {
						type: "processMedia",
						payload: { mediaId: media.mediaId, sourcePath: "/fixture" },
					},
				},
			]),
		);
		const [work] = await a.job.claimPending(1, {
			includeTypes: ["processMedia"],
		});
		const owner = importWorkOwner(work);
		assert.ok(owner);
		let cancellation: Promise<void> | undefined;
		const result = await a.job.finishAttempt(
			work.id,
			1,
			{ status: "completed", result: null },
			work.claimToken,
			{
				write: async (_tx, queue) => {
					// A cancelling session must already be excluded before this callback holds the work row.
					const [probe] = await b.client<
						{ acquired: boolean }[]
					>`SELECT pg_try_advisory_xact_lock(hashtextextended(${parent.id}::text,0)) AS acquired`;
					assert.equal(
						probe.acquired,
						false,
						"cancellation can acquire the admission lock while the finisher owns the work row",
					);
					cancellation = b.job.requestCancellation(parent.id);
					await queue.createIfUnique(
						{
							type: "auto_tagging",
							mediaSourceId: media.mediaSourceId,
							payload: { mediaId: media.mediaId },
						},
						owner,
					);
				},
			},
		);
		assert.equal(result, "completed");
		assert.ok(cancellation);
		await cancellation;
		const [child] = await a.client<
			{ status: string }[]
		>`SELECT status FROM jobs WHERE type='auto_tagging'`;
		assert.equal(child.status, "cancelled");
		assert.equal((await a.job.findById(parent.id))?.status, "cancelled");
		console.log(
			"import completion and cancellation share admission-first lock ordering",
		);
	} finally {
		await a.client.close();
		await b.client.close();
	}
}

async function sharedWorkers() {
	const a = connect(),
		b = connect();
	try {
		await a.db.delete(jobs);
		const [media] = await a.db
			.select({ mediaId: medias.id, mediaSourceId: medias.mediaSourceId })
			.from(medias)
			.limit(1);
		for (const type of [
			"processMedia",
			"auto_tagging",
			"extract_ccip_vector",
			"extract_embedding_vector",
		]) {
			const request = {
				type,
				mediaSourceId: media.mediaSourceId,
				payload: { mediaId: media.mediaId },
			};
			const [first, second] = await Promise.all([
				a.job.create(request),
				b.job.create(request),
			]);
			assert.equal(first.id, second.id);
			const flags =
				type !== "processMedia"
					? { force: true }
					: { skipMetadataExtraction: true };
			const variant = { ...request, payload: { ...request.payload, ...flags } };
			const counts = await Promise.all(
				[a, b].map(({ job }) => job.enqueueMany([request, variant, variant])),
			);
			assert.equal(counts[0] + counts[1], 1);
			assert.equal((await a.db.select().from(jobs)).length, 2);
			await a.db.delete(jobs);
		}
		for (const [type, poolLimit] of [
			["auto_tagging", 2],
			["processMedia", 3],
			["generate_thumbnail", 1],
			["source_export", 1],
		] as const) {
			await a.job.enqueueMany(Array.from({ length: 6 }, () => ({ type })));
			const race = async () =>
				(
					await Promise.all(
						[a, b].map(({ job }) =>
							job.claimPending(5, { includeTypes: [type], poolLimit }),
						),
					)
				).flat();
			const held = await race();
			assert.equal(held.length, poolLimit, type);
			const [first] = held;
			await a.job.finishAttempt(
				first.id,
				1,
				{ status: "completed", result: null },
				first.claimToken,
			);
			assert.equal((await race()).length, 1);
			await a.db.delete(jobs);
		}
		const other = randomUUID();
		await a.db.insert(mediaSources).values({
			id: other,
			name: other,
			type: "local",
			connectionInfo: { path: "/unused" },
		});
		const restore = await a.job.create({
			type: "source_restore",
			mediaSourceId: media.mediaSourceId,
		});
		const next = await a.job.create({
			type: "source_export",
			mediaSourceId: media.mediaSourceId,
		});
		await a.job.create({ type: "source_restore", mediaSourceId: other });
		const claims = (
			await Promise.all([
				a.job.claimPending(3, {
					includeTypes: ["source_restore"],
					poolLimit: 3,
				}),
				b.job.claimPending(1, {
					includeTypes: ["source_export"],
					poolLimit: 1,
				}),
			])
		).flat();
		assert.equal(claims.length, 2);
		assert.deepEqual(
			new Set(claims.map((row) => row.mediaSourceId)),
			new Set([other, media.mediaSourceId]),
		);
		const first = claims.find((row) => row.id === restore.id);
		assert.ok(first);
		await a.job.finishAttempt(
			first.id,
			1,
			{ status: "completed", result: null },
			first.claimToken,
		);
		assert.equal(
			(
				await b.job.claimPending(1, {
					includeTypes: ["source_export"],
					poolLimit: 1,
				})
			)[0]?.id,
			next.id,
		);
		await a.db.delete(jobs);
		await a.client`delete from media_sources where id=${other}`;
		console.log(
			"two workers: media admission, shared limits and source serialization passed",
		);
	} finally {
		await a.client.close();
		await b.client.close();
	}
}

async function scaleMigration() {
	run("createdb", "scale");
	const { client, db } = connect("scale");
	const watcher = connect("scale");
	const inspect = async (connection: SQL) => {
		const [row] = await connection<
			{
				rows: number;
				bytes: number;
				indexes: number;
				index_count: number;
				persistence: string;
			}[]
		>`SELECT count(*)::int AS rows,pg_table_size('jobs')::float8 AS bytes,pg_indexes_size('jobs')::float8 AS indexes,(select count(*)::int from pg_indexes where tablename='jobs') as index_count,(select relpersistence from pg_class where oid='jobs'::regclass) as persistence FROM jobs`;
		return row;
	};
	try {
		await migrate(db, { migrationsFolder: join(root, "before") });
		await client`INSERT INTO media_sources(name,type,connection_info) VALUES ('test','local','{}')`;
		await client`INSERT INTO jobs(type,source_id,payload) SELECT 'processMedia',id,jsonb_build_object('mediaId',gen_random_uuid(),'sourcePath','/fixture') FROM media_sources CROSS JOIN generate_series(1,20774)`;
		const preflight = await Bun.file(
			join(import.meta.dir, "jobs-preflight.sql"),
		).text();
		const duplicates = () => client.unsafe<{ type: string }[]>(preflight);
		assert.equal((await duplicates()).length, 0);
		await client.begin(async (tx) => {
			await tx`SAVEPOINT duplicate_fixture`;
			await tx`INSERT INTO jobs(type,source_id,payload) SELECT 'processMedia',id,jsonb_build_object('mediaId',id) FROM media_sources CROSS JOIN generate_series(1,2)`;
			const conflicts = await tx.unsafe<{ type: string }[]>(preflight);
			assert.ok(
				conflicts.length > 0 &&
					conflicts.every((row) => row.type === "processMedia"),
			);
			await tx`ROLLBACK TO SAVEPOINT duplicate_fixture`;
		});
		const before = await inspect(client);
		assert.equal(before.rows, 20774);
		const disk = await statfs(data);
		const dump = join(root, "scale.dump");
		const startTime = performance.now();
		run("pg_dump", "-Fc", "-f", dump, "scale");
		const backupMs = Math.ceil(performance.now() - startTime);
		await client`SET lock_timeout='5s'`;
		const locked = async () =>
			(
				await watcher.client<
					{ held: boolean }[]
				>`select exists(select from pg_locks where database=(select oid from pg_database where datname=current_database()) and relation='jobs'::regclass and mode='AccessExclusiveLock' and granted) as held`
			)[0].held;
		await locked();
		const begin = performance.now();
		let done = false,
			first = 0,
			last = 0;
		const migration = migrate(db, { migrationsFolder: MIGRATIONS_DIR }).finally(
			() => {
				done = true;
			},
		);
		await Promise.all([
			migration,
			(async () => {
				while (!done) {
					if (await locked()) {
						last = performance.now();
						first ||= last;
					}
					await Bun.sleep(1);
				}
			})(),
		]);
		const elapsedMs = Math.ceil(performance.now() - begin);
		const after = await inspect(client);
		assert.equal(after.rows, before.rows);
		assert.equal(after.persistence, "p");
		assert.ok(after.index_count > before.index_count);
		const rollbackStart = performance.now();
		run("createdb", "scale_rollback");
		run("pg_restore", "-e", "-d", "scale_rollback", dump);
		const rollback = connect("scale_rollback");
		try {
			assert.equal((await inspect(rollback.client)).rows, before.rows);
		} finally {
			await rollback.client.close();
		}
		console.log(
			"scale migration",
			JSON.stringify({
				before,
				after,
				freeBytes: disk.bavail * disk.bsize,
				backupMs,
				elapsedMs,
				observedLockMs: Math.floor(last - first),
				rollbackMs: Math.ceil(performance.now() - rollbackStart),
			}),
		);
	} finally {
		await watcher.client.close();
		await client.close();
	}
	control("stop", "-m", "fast");
	start();
	const restarted = connect("scale");
	try {
		assert.equal((await inspect(restarted.client)).rows, 20774);
		const [first] = await restarted.job.claimPending(1, {
			includeTypes: ["processMedia"],
			poolLimit: 1,
		});
		assert.ok(first.claimToken);
		assert.ok(
			await restarted.job.finishAttempt(
				first.id,
				1,
				{ status: "completed", result: null },
				first.claimToken,
			),
		);
	} finally {
		await restarted.client.close();
	}
}

async function blockedHeartbeats(
	a: ReturnType<typeof connect>,
	b: ReturnType<typeof connect>,
	claim: import("@solid-imager/core/processing").RegionClaim,
) {
	const { sourceId, regionId } = claim.input;
	const scan = await claimSourceSync(a.db, sourceId);
	assert.ok(scan);
	const c = connect();
	try {
		const [vector] = await b.client<{ pid: number }[]>`select pg_backend_pid() as pid`;
		const [source] = await c.client<{ pid: number }[]>`select pg_backend_pid() as pid`;
		await a.client`update region_processing_states set lease_expires_at=clock_timestamp()+interval '3 seconds' where region_id=${regionId}`;
		await a.client`update source_sync_runs set lease_expires_at=clock_timestamp()+interval '3 seconds' where source_id=${sourceId}`;
		let renewals: Promise<unknown> | undefined;
		await a.client.begin(async (tx) => {
			await tx`select region_id from region_processing_states where region_id=${regionId} for update`;
			await tx`select source_id from source_sync_runs where source_id=${sourceId} for update`;
			renewals = Promise.all([
				heartbeatRegionVector(b.db, claim),
				assert.rejects(renewSourceSync(c.db, scan), /Directory sync lease lost/),
			]);
			for (;;) {
				const [state] = await tx<{ blocked: boolean; live: boolean }[]>`
					select pg_backend_pid()=any(pg_blocking_pids(${vector.pid}::int))
						and pg_backend_pid()=any(pg_blocking_pids(${source.pid}::int)) as blocked,
						lease_expires_at>clock_timestamp() as live
					from region_processing_states where region_id=${regionId}`;
				assert.ok(state.live, "Both renewals must queue before expiry");
				if (state.blocked) break;
				await Bun.sleep(10);
			}
			await tx`select pg_sleep(3)`;
		});
		await renewals;
		const [result] = await a.client<{ expired: boolean }[]>`
			select lease_expires_at<=clock_timestamp() as expired from region_processing_states where region_id=${regionId}`;
		assert.ok(result.expired);
		const replacement = await claimSourceSync(a.db, sourceId);
		assert.ok(replacement);
		await finishSourceSync(a.db, replacement, false);
		console.log("blocked source and region heartbeats rejected after expiry");
	} finally {
		await c.client.close();
	}
}

async function regionVectorRace(){
 const a=connect(), b=connect();
 try{
 const [media]=await a.db.select().from(medias).limit(1);
 const [region]=await a.db.insert(mediaRegions).values({kind:"manual",mediaId:media.id,state:"registered",sourceRevision:"fixture",sourceModifiedAt:media.modifiedAt,x:0,y:0,width:1,height:1}).returning();
 const input={regionId:region.id,mediaId:media.id,sourceId:media.mediaSourceId,sourceRevision:"fixture",revision:1,box:[0,0,1,1],kind:"ccip",model:"ccip",modelRevision:"old",provider:"local",device:null,embeddingVersion:1,rendererVersion:1,transparent:false} satisfies import("@solid-imager/core/processing").RegionVectorInput;
 await requestRegionVector(a.db,input);
 const claims=await Promise.all([a,b].map(c=>claimRegionVector(c.db,"ccip",100)));
 assert.equal(claims.filter(Boolean).length,1);
 const old=claims[0]??claims[1];
 assert.ok(old);
 await blockedHeartbeats(a, b, old);
 await requestRegionVector(b.db,{...input,modelRevision:"new"});
 const current=await claimRegionVector(b.db,"ccip",100);
 assert.ok(current);
 const publish=(claim:typeof current,label:string)=>a.db.transaction(tx=>completeRegionVector(tx,claim,async()=>{
 await tx.update(mediaRegions).set({label}).where(eq(mediaRegions.id,region.id));
 }));
 assert.equal(await publish(old,"stale"),false);
 await assert.rejects(a.db.transaction(tx=>completeRegionVector(tx,current,async()=>{
 await tx.update(mediaRegions).set({label:"rollback"}).where(eq(mediaRegions.id,region.id));
 throw new Error("interrupted output");
 })),/interrupted output/);
 const [check]=await b.db.select().from(mediaRegions).where(eq(mediaRegions.id,region.id));
 assert.equal(check.label,null);
 assert.equal(await publish(current,"current"),true);
 const [done]=await b.db.select().from(regionProcessingStates).where(eq(regionProcessingStates.regionId,region.id));
 assert.equal(done.completedRevision,current.requestedRevision);
 await a.db.delete(mediaRegions).where(eq(mediaRegions.id,region.id));
 console.log("region concurrent claims, supersession and output rollback passed");
 }finally{await a.client.close();await b.client.close();}
}

async function mediaProcessingRace() {
	const a = connect(),
		b = connect();
	try {
		const [media] = await a.db.select().from(medias).limit(1);
		const id = media.id;
		const task = {
			kind: "thumbnail" as const,
			schemaVersion: 1,
			directory: "thumb",
			size: 256,
			quality: 80,
		};
		const [first, duplicate] = await Promise.all([
			a.mediaProcessing.request(id, task),
			b.mediaProcessing.request(id, task),
		]);
		assert.equal(first.requestedRevision, duplicate.requestedRevision);
		const claims = await Promise.all([
			a.mediaProcessing.claim(["thumbnail"]),
			b.mediaProcessing.claim(["thumbnail"]),
		]);
		assert.equal(claims.filter(Boolean).length, 1);
		const old = claims[0] ?? claims[1];
		assert.ok(old);
		const [connection] = await b.client<
			{ pid: number }[]
		>`select pg_backend_pid() as pid`;
		// Simulate a deletion that has locked the source but has not reached its media yet.
		let waiting: Promise<typeof first> | undefined;
		await a.db.transaction(async (tx) => {
			await tx
				.select({ id: mediaSources.id })
				.from(mediaSources)
				.where(eq(mediaSources.id, media.mediaSourceId))
				.for("update");
			waiting = b.mediaProcessing.request(id, task);
			const deadline = Date.now() + 5000;
			for (;;) {
				const [result] = await tx
					.select({
						blocked: sql<boolean>`pg_backend_pid()=any(pg_blocking_pids(${connection.pid}::int))`,
					})
					.from(medias)
					.where(eq(medias.id, id));
				if (result.blocked) break;
				assert.ok(
					Date.now() < deadline,
					"processing did not wait on the source",
				);
				await Bun.sleep(10);
			}
			await tx
				.select({ id: medias.id })
				.from(medias)
				.where(eq(medias.id, id))
				.for("update", { noWait: true });
		});
		assert.equal((await waiting)?.requestedRevision, first.requestedRevision);
		let late: Promise<boolean> | undefined;
		const next = await a.db.transaction(async (tx) => {
			const replacement = await a.mediaProcessing.request(
				id,
				{ ...task, size: 512 },
				tx,
			);
			late = b.mediaProcessing.complete(old, async () =>
				assert.fail("stale output reached publication"),
			);
			const deadline = Date.now() + 5000;
			for (;;) {
				const [result] = await tx
					.select({
						blocked: sql<boolean>`pg_backend_pid()=any(pg_blocking_pids(${connection.pid}::int))`,
					})
					.from(medias)
					.where(eq(medias.id, id));
				if (result.blocked) break;
				assert.ok(
					Date.now() < deadline,
					"old completion did not wait for replacement",
				);
				await Bun.sleep(10);
			}
			return replacement;
		});
		assert.equal(await late, false);
		assert.notEqual(first.requestedRevision, next.requestedRevision);
		const current = await b.mediaProcessing.claim(["thumbnail"]);
		assert.ok(current);
		assert.equal(current.requestedRevision, next.requestedRevision);
		const publish = async (handle: unknown) => {
			await requireJobTransaction(handle)
				.update(medias)
				.set({ description: "processing fixture" })
				.where(eq(medias.id, id));
		};
		await assert.rejects(
			b.mediaProcessing.complete(current, async (handle) => {
				await publish(handle);
				throw new Error("interrupt output");
			}),
			/interrupt output/,
		);
		const [unchanged] = await a.db
			.select()
			.from(medias)
			.where(eq(medias.id, id));
		assert.equal(unchanged.description, media.description);
		assert.equal(await b.mediaProcessing.complete(current, publish), true);
		const [ready] = await a.mediaProcessing.list(id);
		assert.equal(ready.completedRevision, next.requestedRevision);
		const [published] = await a.db
			.select()
			.from(medias)
			.where(eq(medias.id, id));
		assert.equal(published.description, "processing fixture");
		await a.db
			.update(medias)
			.set({ description: media.description })
			.where(eq(medias.id, id));
		console.log(
			"media processing concurrent claim, supersession and atomic output passed",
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
			const [initial] = await a.job.claimPending(1);
			assert.equal(initial.id, first.id);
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
					claimToken: initial.claimToken,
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
				await b.client`UPDATE jobs SET lease_expires_at=clock_timestamp() WHERE id=${first.id}`;
				await b.job.requeueStaleInProgress();
				const [next] = await b.job.claimPending(1);
				assert.equal(next.attemptCount, 2);
				await Promise.all([
					newStore.upsert(record, {
						...old,
						attemptCount: 2,
						claimToken: next.claimToken,
					}),
					assert.rejects(
						oldStore.upsert({ ...record, vector: vector.map((v) => -v) }, old),
						/Vector job no longer current/,
					),
				]);
				assert.equal((await oldStore.get(media.mediaId))?.vector[0], 1);
				await a.client`UPDATE media SET modified_at=modified_at+interval '1 microsecond' WHERE id=${media.mediaId}`;
				await assert.rejects(
					newStore.upsert(record, {
						...old,
						attemptCount: 2,
						claimToken: next.claimToken,
					}),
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
		const children = await a.job.claimPending(2);
		assert.equal(children.length, 2);
		const token = (id: string) =>
			children.find((child) => child.id === id)?.claimToken;
		await Promise.all([
			a.job.recordBatchChildOutcome(
				parent.id,
				mixed.id,
				1,
				1,
				1,
				token(mixed.id),
			),
			b.job.recordBatchChildOutcome(
				parent.id,
				success.id,
				1,
				1,
				0,
				token(success.id),
			),
		]);
		await a.job.recordBatchChildOutcome(
			parent.id,
			mixed.id,
			1,
			1,
			1,
			token(mixed.id),
		);
		await Promise.all([
			a.job.finishAttempt(
				mixed.id,
				1,
				{
					status: "failed",
					error: "partial failure",
				},
				token(mixed.id),
			),
			b.job.finishAttempt(
				success.id,
				1,
				{ status: "completed", result: null },
				token(success.id),
			),
		]);
		const final = await b.job.findById(parent.id);
		assert.equal(final?.status, "failed");
		assert.deepEqual(final.payload, { total: 3, processed: 2, failed: 1 });
		const broken = await a.job.create({
			type: "batch_ccip_parent",
			status: "in_progress",
			payload: { total: 3, processed: 0, failed: 0 },
		});
		await a.job.create({
			...request,
			parentId: broken.id,
			payload: { mediaIds: [target, "invalid"] },
		});
		await a.job.create({
			type: "unknown_job",
			parentId: broken.id,
			payload: "{broken",
		});
		const peers = await b.job.claimPending(2);
		assert.equal(peers.length, 2);
		await Promise.all(
			[a, b].map(({ job }, index) =>
				job.finishAttempt(
					peers[index].id,
					1,
					{ status: "failed", error: "Rejected before dispatch" },
					peers[index].claimToken,
				),
			),
		);
		const rejected = await a.job.findById(broken.id);
		assert.equal(rejected?.status, "failed");
		assert.deepEqual(rejected.payload, { total: 3, processed: 0, failed: 3 });
		console.log(
			"CCIP member lookup, parallel outcomes and aggregate completion passed",
		);
	} finally {
		await Promise.all([a.client.close(), b.client.close()]);
	}
}

async function interruptWorker(phase: "before" | "during" | "after") {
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
		const previous = await job.findById(id);
		await client`UPDATE jobs SET lease_expires_at=clock_timestamp() WHERE id=${id}`;
		await job.requeueStaleInProgress();
		const [next] = await job.claimPending(1);
		assert.equal(next.id, id);
		assert.equal(next.attemptCount, 2);
		assert.equal(
			await job.finishAttempt(
				id,
				1,
				{ status: "completed", result: "old" },
				previous?.claimToken,
			),
			null,
		);
		assert.equal(
			await job.finishAttempt(
				id,
				2,
				{
					status: "completed",
					result: { attempt: 2 },
				},
				next.claimToken,
				phase === "during"
					? {
							write: async (tx) => {
								await requireJobTransaction(tx).execute(
									sql`insert into committed_output values (${id})`,
								);
							},
						}
					: undefined,
			),
			"completed",
		);
		if (phase === "during")
			assert.equal(
				(
					await client<
						{ id: string }[]
					>`select id from committed_output where id=${id}`
				).length,
				1,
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
		await fresh.client`UPDATE jobs SET lease_expires_at=clock_timestamp() WHERE id=${id}`;
		await fresh.job.requeueStaleInProgress();
		const [claimed] = await fresh.job.claimPending(1);
		assert.equal(claimed.id, id);
		assert.equal(claimed.attemptCount, 2);
		assert.equal(
			await fresh.job.finishAttempt(
				id,
				1,
				{
					status: "failed",
					error: "stale",
				},
				row.claimToken,
			),
			null,
		);
	} finally {
		await fresh.client.close();
	}
}

async function retryConflict(
	a: ReturnType<typeof connect>,
	b: ReturnType<typeof connect>,
) {
	const [source] = await a.db
		.insert(mediaSources)
		.values({
			name: randomUUID(),
			type: "local",
			connectionInfo: { path: "/unused" },
		})
		.returning();
	try {
		for (const type of [
			"generate_thumbnail",
			"auto_tagging",
			"processMedia",
			"extract_ccip_vector",
			"extract_embedding_vector",
		]) {
			const payload = { mediaId: randomUUID(), size: 512, force: false };
			const rows = await a.db
				.insert(activeRuns)
				.values(
					[0, 1].map(() => ({
						type,
						mediaSourceId: source.id,
						status: "failed" as const,
						payload,
					})),
				)
				.returning();
			const results = await Promise.all([
				retryStandaloneRun(a.db, rows[0]),
				retryStandaloneRun(b.db, rows[1]),
			]);
			assert.deepEqual(
				new Set(results.map((result) => result.status)),
				new Set(["queued", "conflict"]),
			);
		}
	} finally {
		await a.db.delete(mediaSources).where(eq(mediaSources.id, source.id));
	}
}

async function fixedBatchRace(
	a: ReturnType<typeof connect>,
	b: ReturnType<typeof connect>,
) {
	const [source] = await a.db
		.insert(mediaSources)
		.values({
			name: randomUUID(),
			type: "local",
			connectionInfo: { path: "/unused" },
		})
		.returning();
	const ids: string[] = [randomUUID(), randomUUID()];
	await a.db.insert(medias).values(
		ids.map((id) => ({
			id,
			mediaSourceId: source.id,
			mediaType: "image" as const,
			width: 16,
			height: 16,
			filePath: id,
			fileName: id,
		})),
	);
	const batch = await a.db.transaction((tx) =>
		createFixedMediaBatch(
			tx,
			{ kind: "embedding", mediaSourceId: source.id, force: true },
			tx
				.select({
					id: medias.id,
					source: medias.mediaSourceId,
					label: medias.fileName,
				})
				.from(medias)
				.where(eq(medias.mediaSourceId, source.id)),
		),
	);
	assert.equal(batch.total, 2);
	const [work] = await a.job.claimPending(1);
	assert.ok(
		work.payload &&
			typeof work.payload === "object" &&
			"mediaId" in work.payload &&
			typeof work.payload.mediaId === "string" &&
			ids.includes(work.payload.mediaId),
	);
	assert.deepEqual(work.payload, {
		force: true,
		mediaId: work.payload.mediaId,
		importBatchId: batch.id,
		importTargetId: work.parentId,
	});
	await a.job.finishAttempt(
		work.id,
		work.attemptCount ?? 1,
		{ status: "completed", result: null },
		work.claimToken,
	);
	await b.job.requestCancellation(batch.id);
	const resumed = await Promise.all([
		a.job.retryFailedBatch(batch.id),
		b.job.retryFailedBatch(batch.id),
	]);
	assert.equal(resumed.filter(Boolean).length, 1);
	const claims = (
		await Promise.all([a.job.claimPending(2), b.job.claimPending(2)])
	).flat();
	assert.equal(claims.length, 1);
	const [next] = claims;
	assert.notEqual(next.id, work.id);
	await Promise.all(
		[a, b].map((conn) =>
			conn.job.finishAttempt(
				next.id,
				next.attemptCount ?? 1,
				{ status: "completed", result: null },
				next.claimToken,
			),
		),
	);
	const [totals] =
		await a.client`select (p.payload->>'processed')::int as processed,
 count(i.id)::int as items from batch_runs p join batch_items i on i.parent_id=p.id
 where p.id=${batch.id} and p.status='completed' and i.status='completed' group by p.payload`;
	assert.equal(totals.processed, 2);
	assert.equal(totals.items, 2);

	assert.equal((await b.db.transaction(inspectRuntime)).inconsistentBatches, 0);
	const thumb = await queueFixedBatch(a.db, {
		kind: "thumbnail",
		mediaSourceId: source.id,
		ids,
		size: 256,
	});
	assert.equal(thumb?.total, 2);
	const [thumbnail] = await b.job.claimPending(1, {
		includeTypes: ["generate_thumbnail"],
	});
	assert.ok(
		thumbnail.payload &&
			typeof thumbnail.payload === "object" &&
			"size" in thumbnail.payload,
	);
	assert.equal(thumbnail.payload.size, 256);
	await a.db.delete(mediaSources).where(eq(mediaSources.id, source.id));
	console.log(
		"fixed batch concurrent retry, claim and duplicate publication passed",
	);
}

async function runCutover() {
	const a = connect(),
		b = connect();
	try {
		await a.db.delete(jobs);
		const [source] = await a.db
			.insert(mediaSources)
			.values({
				name: randomUUID(),
				type: "local",
				connectionInfo: { path: "/unused" },
			})
			.returning();
		await recordSourceChange(a.db, source.id, "test.png", "upsert");
		const scans = await Promise.all([
			claimSourceSync(a.db, source.id),
			claimSourceSync(b.db, source.id),
		]);
		const [owner] = scans.filter((c) => c !== null);
		assert.equal(scans.filter(Boolean).length, 1);
		await recordSourceChange(b.db, source.id, "test.png", "delete");
		await finishSourceSync(a.db, owner, true);
		const [marker] =
			await b.client`select operation from source_sync_changes where source_id=${source.id}`;
		assert.equal(marker.operation, "delete");
		await a.db.delete(mediaSources).where(eq(mediaSources.id, source.id));
		await retryConflict(a, b);
		await switchImports(a.db, "dedicated", 0);
		const [row] = await a.db
			.insert(jobs)
			.values({
				type: "downloadImage",
				payload: { targetUrl: "https://example.org" },
			})
			.returning();
		await switchRuntime(a.db, "prepare", 0);
		await a.db.update(jobs).set({ retryCount: 1 }).where(eq(jobs.id, row.id));
		assert.deepEqual((await a.db.transaction(inspectRuntime)).diff, {
			missing: 0,
			extra: 0,
			changed: 0,
		});
		await assert.rejects(
			a.db.transaction(async (tx) => {
				await switchRuntime(tx, "activate", 1);
				throw new Error("interrupt");
			}),
			/interrupt/,
		);
		assert.equal((await b.db.select().from(jobs)).length, 1);
		await switchRuntime(a.db, "activate", 1);
		const [legacy, ...claims] = await Promise.all([
			b.client`update jobs set status='in_progress' where id=${row.id} returning id`,
			a.job.claimPending(1),
			b.job.claimPending(1),
		]);
		assert.equal(legacy.length, 0);
		assert.equal(claims.flat().length, 1);
		await assert.rejects(
			b.db.insert(jobs).values({ type: "downloadImage" }).execute(),
		);
		await a.db
			.update(activeRuns)
			.set({ status: "completed", claimToken: null, leaseExpiresAt: null })
			.where(eq(activeRuns.id, row.id));
		await fixedBatchRace(a, b);
		await assert.rejects(
			a.db.transaction(async (tx) => {
				await switchRuntime(tx, "retire", 2);
				throw new Error("interrupt retirement");
			}),
			/interrupt retirement/,
		);
		assert.equal(
			(await b.db.transaction(inspectRuntime)).storage.retired,
			false,
		);
		await b.client.begin(async (tx) => {
			await tx`select id from jobs`;
			await assert.rejects(switchRuntime(a.db, "retire", 2));
		});
		await switchRuntime(a.db, "retire", 2);
		await retryConflict(a, b);
		console.log("standalone retry conflicts before cutover and after retirement passed");
		// A scan of retired_jobs would block behind this lock and invalidate the baseline.
		await a.client.begin(async (locker) => {
			await locker`lock table retired_jobs in access exclusive mode`;
			const audit = await b.db.transaction(async (tx) => {
				await tx.execute(sql`set local lock_timeout = '1s'`);
				return auditRuns(tx);
			}, { isolationLevel: "repeatable read" });
			assert.equal(audit.runtime.storage.retired, true);
			assert.equal(audit.imports.diff, null);
			assert.ok(audit.archive.some((item) => item.type === "downloadImage" && item.destination === "download_runs"));
			assert.ok(!JSON.stringify(audit).includes("example.org"));
		});
		await assert.rejects(b.db.select().from(jobs).execute());
		await assert.rejects(
			b.db.insert(jobs).values({ type: "downloadImage" }).execute(),
		);
		const [created] = await b.db
			.insert(activeRuns)
			.values({ type: "downloadImage" })
			.returning();
		const [claimed] = await a.job.claimPending(1);
		assert.equal(claimed.id, created.id);
		await assert.rejects(switchRuntime(b.db, "rollback", 3), /Drain/);
		await a.job.finishAttempt(
			claimed.id,
			claimed.attemptCount ?? 1,
			{ status: "completed", result: null },
			claimed.claimToken,
		);
		await switchRuntime(a.db, "rollback", 3);
		assert.equal(
			(await b.db.select().from(jobs).where(eq(jobs.id, created.id)))[0].status,
			"completed",
		);
		console.log(
			"legacy jobs retirement, competing reader, new work and rollback passed",
		);
		assert.equal((await b.db.select().from(jobs))[0].status, "completed");
		await switchImports(a.db, "legacy", 1);
		await a.db.delete(jobs);
		console.log(
			"run authority, interrupted switch, concurrent claims and rollback passed",
		);
	} finally {
		await a.client.close();
		await b.client.close();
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
	await leases();
	await retrySchedule();
	await mediaProcessingRace();
 await regionVectorRace();
	await vectorAdmission();
	await importReceiptMirror();
	await importCancellationOrder();
	await sharedWorkers();
	await scaleMigration();
	await ccipBatch();
	await resultTypes();
	await interruptWorker("before");
	await interruptWorker("during");
	await interruptWorker("after");
	await crash();
	await runCutover();
	// Route the application DB singleton and upload staging to this disposable cluster only.
	Object.assign(process.env, {
		DB_POSTGRES_DRIVER: "bun-sql",
		DB_HOST: env.PGHOST,
		PGPORT: port,
		POSTGRES_DB: "postgres",
		POSTGRES_USER: env.PGUSER,
		POSTGRES_PASSWORD: password,
		SOLID_IMAGER_JOB_TRANSFER_DIR: join(root, "transfers"),
	});
	const { checkJsonbBindings } = await import("../src/tests/rehearsal/jsonb-bindings");
	await checkJsonbBindings(root);
	console.log("durable recovery and stale attempt rejection passed");
} finally {
	if (await Bun.file(join(data, "postmaster.pid")).exists())
		control("stop", "-m", "fast");
	await rm(root, { recursive: true, force: true });
}
