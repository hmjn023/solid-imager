import { reserveImportFiles } from "@solid-imager/backend/services/import-submission";
import { activeRuns } from "@solid-imager/db";
import { medias, mediaPublications, mediaUrls } from "@solid-imager/db/schema";
import { recoverMediaPublications } from "@solid-imager/backend/services/recover-media-publications";
import assert from "node:assert/strict";
import { copyFile, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createMediaProcessingService } from "@solid-imager/application/media-processing";
import { createRepositories } from "@solid-imager/db";
import { eq, sql } from "drizzle-orm";
import { db } from "@solid-imager/backend/db";
import { getExecutor } from "@solid-imager/backend/db/executor";
import { DrizzleTransactionManager } from "@solid-imager/backend/db/transaction-manager";
import { requestMediaProcessing } from "@solid-imager/backend/jobs/media-tasks";
import { ImageProcessor } from "@solid-imager/backend/processing/image-processor";
import { ServerMediaStorage } from "@solid-imager/backend/storage/server-media-storage";

export async function checkRegistration(
	root: string,
	sourceId: string,
	original: string,
) {
	const repos = createRepositories(getExecutor, console);
	const notifications: string[] = [];
	const service = createMediaProcessingService({
		transactionManager: DrizzleTransactionManager,
		sourceRepo: repos.source,
		mediaRepo: repos.media,
		tagRepo: repos.tag,
		authorRepo: repos.author,
		characterRepo: repos.character,
		ipRepo: repos.ip,
		projectRepo: repos.project,
		jobRepo: { ...repos.job, requestMediaProcessing },
		imageProcessor: ImageProcessor,
		mediaStorage: ServerMediaStorage,
		enableAutoTagging: false,
		supportedExtensions: { image: [".png"], video: [], audio: [] },
		generateThumbnail: async () => {
			throw new Error("Unexpected thumbnail execution");
		},
		publishSourceEvent: (_source, event) => notifications.push(event),
	});
	const filename = crypto.randomUUID() + ".png";
	await copyFile(join(root, original + ".png"), join(root, filename));
	const register = () =>
		service.registerAndProcess(sourceId, filename, {
			sourceUrls: ["https://example.org/atomic"],
		});
	await db.execute(
		sql`alter table media_processing_states add constraint reject_thumbnail check(task_kind <> 'thumbnail') not valid`,
	);
	try {
		await assert.rejects(register());
		assert.equal(await repos.media.findByPath(sourceId, filename), null);
		assert.equal(notifications.length, 0);
	} finally {
		await db.execute(
			sql`alter table media_processing_states drop constraint reject_thumbnail`,
		);
	}
	const registered = await register();
	const tasks = await repos.mediaProcessing.list(registered.id);
	for (const kind of ["metadata", "thumbnail"])
		assert.equal(tasks.filter((row) => row.input.task.kind === kind).length, 1);
	assert.deepEqual(notifications, ["media-added"]);
	console.log(
		"Bun.SQL: registration rollback, retry and post-commit notification passed",
	);

	const name = crypto.randomUUID() + ".png";
	const run = async (...args: string[]) => {
		const child = Bun.spawn(
			[
				process.execPath,
				join(import.meta.dir, "interrupted-publication.ts"),
				root,
				sourceId,
				original,
				name,
				...args,
			],
			{
				env: { ...process.env, CONFIG_PATH: join(root, "config.json") },
				stdout: "ignore",
				stderr: "inherit",
				timeout: 30000,
			},
		);
		const code = await child.exited;
		if (args[1] === "resume" || args[1] === "retry-processing")
			assert.equal(code, 0);
		else assert.equal(child.signalCode, "SIGKILL");
	};
	const pending = () =>
		db
			.select()
			.from(mediaPublications)
			.where(eq(mediaPublications.sourceId, sourceId));
	// SIGKILL after writing bytes, before a publishable file identity is available.
	await run("", "stage");
	const [stage] = await pending();
	assert.ok(stage);
	assert.deepEqual(
		await readFile(join(root, stage.stage, name)),
		await readFile(join(root, original + ".png")),
	);
	await recoverMediaPublications();
	assert.ok((await readdir(root)).includes(stage.stage));
	await db
		.update(mediaPublications)
		.set({ intent: sql`jsonb_set(intent,'{expires}','0')` })
		.where(eq(mediaPublications.id, stage.id));
	await recoverMediaPublications();
	assert.deepEqual(await pending(), []);
	assert.ok(!(await readdir(root)).includes(stage.stage));
	console.log(
		"Bun.SQL: SIGKILL before publication and expired stage collection passed",
	);
	await run();
	assert.deepEqual(
		await readFile(join(root, name)),
		await readFile(join(root, original + ".png")),
	);
	assert.equal(await repos.media.findByPath(sourceId, name), null);
	const rows = await pending();
	assert.equal(rows.length, 1);
	assert.equal(rows[0].committed, false);
	assert.ok((await readdir(root)).includes(rows[0].stage));
	await recoverMediaPublications();
	await recoverMediaPublications();
	assert.deepEqual(await pending(), []);
	assert.ok(!(await readdir(root)).includes(rows[0].stage));
	const recovered = await repos.media.findByPath(sourceId, name);
	assert.ok(recovered);
	assert.equal(recovered.description, "interrupted");
	const urls = await db
		.select()
		.from(mediaUrls)
		.where(eq(mediaUrls.mediaId, recovered.id));
	assert.deepEqual(
		urls.map((row) => row.url),
		["https://example.org/recovered"],
	);
	const requested = await repos.mediaProcessing.list(recovered.id);
	for (const kind of ["metadata", "thumbnail"])
		assert.equal(
			requested.filter((row) => row.input.task.kind === kind).length,
			1,
		);
	console.log(
		"Bun.SQL: SIGKILL after file publication and idempotent recovery passed",
	);

	// The existing file forces a numbered path. Replaying the input as a new save would create _2.
	const {
		reservations: [workId],
	} = await reserveImportFiles(sourceId, [name], "import_upload");
	await run(workId);
	const numbered = name.replace(".png", "_1.png");
	assert.equal((await pending())[0].filePath, numbered);
	assert.equal(await repos.media.findByPath(sourceId, numbered), null);
	await db
		.update(activeRuns)
		.set({ leaseExpiresAt: new Date(0) })
		.where(eq(activeRuns.id, workId));
	// This worker was already running. It must not claim work ahead of recovery.
	const interrupted = await repos.job.findById(workId);
	assert.ok(interrupted?.claimToken);
	await repos.job.requeueStaleInProgress();
	assert.equal(
		(await repos.job.findById(workId))?.claimToken,
		interrupted.claimToken,
	);
	await run(workId, "resume");
	assert.deepEqual(await pending(), []);
	const batchMedia = await repos.media.findByPath(sourceId, numbered);
	assert.ok(batchMedia);
	const [producer] = await db
		.select()
		.from(activeRuns)
		.where(eq(activeRuns.id, workId));
	assert.ok(producer.parentId);
	const children = await db
		.select()
		.from(activeRuns)
		.where(eq(activeRuns.parentId, producer.parentId));
	assert.equal(
		children.filter((child) => child.type === "processMedia").length,
		1,
	);
	assert.ok(!(await readdir(root)).includes(name.replace(".png", "_2.png")));
	assert.deepEqual(
		await readFile(join(root, name)),
		await readFile(join(root, original + ".png")),
	);
	console.log(
		"Bun.SQL: interrupted batch upload reclaimed its numbered path and processing child",
	);

	const ticket = children.find((child) => child.type === "processMedia");
	assert.ok(ticket);
	await run(ticket.id, "processing");
	const cache = join(root, "cache", sourceId);
	const large = batchMedia.id + ".webp";
	assert.ok((await readdir(cache)).includes(large));
	const stages = () => repos.mediaProcessing.list(batchMedia.id);
	assert.deepEqual(
		(await stages()).map((stage) => stage.status),
		["in_progress", "in_progress"],
	);
	const inference = async () =>
		(
			await db
				.select()
				.from(activeRuns)
				.where(eq(activeRuns.parentId, ticket.parentId ?? ""))
		).filter((child) => child.type === "auto_tagging");
	assert.equal((await inference()).length, 0);
	await db
		.update(activeRuns)
		.set({ leaseExpiresAt: new Date(0) })
		.where(eq(activeRuns.id, ticket.id));
	await repos.job.requeueStaleInProgress();
	assert.deepEqual(
		(await stages()).map((stage) => stage.status),
		["pending", "pending"],
	);
	await run(ticket.id, "retry-processing");
	assert.deepEqual(
		(await stages()).map((stage) => stage.status),
		["ready", "ready"],
	);
	assert.equal((await inference()).length, 1);
	assert.ok(
		!(await readdir(cache)).some((file) => file.startsWith(".processing-")),
	);
	for (const file of [join(cache, large), join(cache, "256", large)])
		assert.ok((await readFile(file)).length);
	console.log(
		"Bun.SQL: SIGKILL during thumbnail publication rolled back and resumed one inference request",
	);

	await run("", "committed");
	const [committed] = await pending();
	assert.equal(committed.committed, true);
	const edited = await repos.media.findByPath(sourceId, committed.filePath);
	assert.ok(edited);
	await db
		.update(medias)
		.set({ description: "edited" })
		.where(eq(medias.id, edited.id));
	await recoverMediaPublications();
	assert.deepEqual(await pending(), []);
	assert.ok(!(await readdir(root)).includes(committed.stage));
	assert.equal(
		(await repos.media.findByPath(sourceId, committed.filePath))?.description,
		"edited",
	);
	console.log(
		"Bun.SQL: SIGKILL after commit only cleans the stage and preserves later edits",
	);
}
