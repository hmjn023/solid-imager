import { cp } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, expect, it } from "vitest";
import { migrateSavedBatches } from "@solid-imager/backend/services/ai-batch-targets";
import { medias } from "@solid-imager/db/schema";
import { createRepositories, relations } from "@solid-imager/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createPglite } from "@solid-imager/backend/db/pglite";
import { checkPgliteRuntime } from "@solid-imager/backend/db/pglite-check";
import { MIGRATIONS_DIR } from "../paths";
import { cli, legacyDatabase } from "./pglite-legacy";
const legacy = legacyDatabase();
const { fixture } = legacy;
beforeAll(legacy.prepare, 30000);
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
