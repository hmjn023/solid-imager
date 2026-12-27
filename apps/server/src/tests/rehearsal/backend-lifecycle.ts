import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = await mkdtemp(join(tmpdir(), "solid-imager-backend-"));
const data = join(directory, "postgres");
const config = join(directory, "config.json");
const lock = join(data, ".solid-imager-lock");
Object.assign(process.env, {
	DB_HOST: "pglite",
	PGLITE_DATA_DIR: data,
	CONFIG_PATH: config,
	SOLID_IMAGER_JOB_TRANSFER_DIR: join(directory, "transfers"),
});
try {
	const signals = () => [
		process.listenerCount("SIGINT"),
		process.listenerCount("SIGTERM"),
	];
	const before = signals();
	const { createBackend } = await import("@solid-imager/backend");
	const { services } = await import("@solid-imager/backend/service-registry");
	const { db } = await import("@solid-imager/backend/db");
	const backend = createBackend();
	const other = createBackend({ backgroundWorker: false });
	const { client } = backend;
	await assert.rejects(client.sources.list(), /Backend is not running/);
	await assert.rejects(backend.start(), /schema is out of date/);
	assert.equal(existsSync(lock), false);
	assert.equal((await Bun.file(join(data, "PG_VERSION")).text()).trim(), "19");
	const migration = Bun.spawn([process.execPath, "scripts/migrate.ts"], {
		env: { ...process.env, DB_HOST: "pglite", PGLITE_DATA_DIR: data },
		cwd: join(import.meta.dir, "../../.."),
		stdout: "inherit",
		stderr: "inherit",
	});
	assert.equal(await migration.exited, 0);

	await writeFile(config, "{");
	await assert.rejects(backend.start(), /corrupted/);
	assert.equal(existsSync(lock), false);
	await rm(config);
	await Promise.all([backend.start(), backend.start()]);
	assert.equal(existsSync(lock), true);
	assert.deepEqual(await client.health(), {
		service: "solid-imager",
		status: "ok",
	});
	await assert.rejects(client.projects.create({ name: "" }), {
		code: "BAD_REQUEST",
	});
	assert.deepEqual(await client.projects.list(), []);
	const created = await client.projects.create({ name: "initial" });
	assert(created.createdAt instanceof Date);
	await client.projects.update({ id: created.id, data: { name: "persisted" } });
	const { handleApiRequest } =
		await import("../../infrastructure/api/http-handler");
	const url = "http://localhost/api/projects";
	const response = await handleApiRequest(new Request(url), () => {});
	assert.equal(response.status, 200);
	assert.deepEqual(
		await response.json(),
		JSON.parse(JSON.stringify(await client.projects.list())),
	);
	const denied = await handleApiRequest(
		new Request(url, {
			method: "POST",
			headers: {
				origin: "https://untrusted.invalid",
				"content-type": "application/json",
			},
			body: JSON.stringify({ name: "denied" }),
		}),
		() => {},
	);
	assert.equal(denied.status, 403);
	assert.equal((await client.projects.list()).length, 1);

	// A read must preserve a cached snapshot. A successful local library write invalidates it.
	const { libraryStatisticsCache } =
		await import("@solid-imager/backend/services/library-read-cache");
	let loads = 0;
	const readSnapshot = () =>
		libraryStatisticsCache.read("probe", () => {
			loads++;
			return client.media.statistics({ timeZone: "UTC" });
		});
	await readSnapshot();
	await client.ips.list();
	await readSnapshot();
	assert.equal(loads, 1);
	await client.ips.create({ name: "library write" });
	await readSnapshot();
	assert.equal(loads, 2);

	const { code } = await client.viewer.issuePixivBrowserCode({ userId: "42" });
	const first = db.$client;
	const worker = services.getJobWorker();
	await assert.rejects(other.start(), /Another backend/);
	await other.close();
	await assert.rejects(other.client.projects.list(), /Backend is not running/);
	assert.equal(services.getJobWorker(), worker);
	assert.equal(db.$client, first);
	const events = await client.jobs.events({});
	const waiting = events.next();
	await Promise.all([backend.close(), backend.close()]);
	assert.equal((await waiting).done, true);
	assert.equal(existsSync(lock), false);
	await assert.rejects(client.projects.list(), /Backend is not running/);
	assert.equal(existsSync(lock), false);
	assert.throws(() => services.getJobWorker(), /not been registered/);
	await backend.start();
	await assert.rejects(client.viewer.loginPixiv({ code }), {
		code: "BAD_REQUEST",
	});
	assert.notEqual(db.$client, first);
	assert.notEqual(services.getJobWorker(), worker);
	assert.deepEqual(await services.getSourceRepository().findAll(), []);
	assert.equal(
		(await client.projects.get({ id: created.id })).name,
		"persisted",
	);
	await backend.close();
	await other.start();
	await assert.rejects(client.projects.list(), /Backend is not running/);
	await other.client.projects.delete({ id: created.id });
	assert.deepEqual(await other.client.projects.list(), []);
	await other.close();
	assert.equal(existsSync(lock), false);
	assert.deepEqual(signals(), before);
	console.log("Backend lifecycle passed");
} finally {
	await rm(directory, { recursive: true, force: true });
}
