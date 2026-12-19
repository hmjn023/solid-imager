import assert from "node:assert/strict";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { createMediaProcessingService } from "@solid-imager/application/media-processing";
import { createRepositories } from "@solid-imager/db";
import { sql } from "drizzle-orm";
import { db } from "../../infrastructure/db";
import { getExecutor } from "../../infrastructure/db/executor";
import { DrizzleTransactionManager } from "../../infrastructure/db/transaction-manager";
import { requestMediaProcessing } from "../../infrastructure/jobs/media-tasks";
import { ImageProcessor } from "../../infrastructure/processing/image-processor";
import { ServerMediaStorage } from "../../infrastructure/storage/server-media-storage";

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
}
