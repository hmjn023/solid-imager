import type { JobOutput } from "@solid-imager/core/jobs";
import { processJob } from "@solid-imager/backend/services/job-dispatch-service";
import { processMediaTicket } from "@solid-imager/backend/jobs/media-tickets";
import { services } from "@solid-imager/backend/service-registry";
import assert from "node:assert/strict";
import { join } from "node:path";
import { SQL } from "bun";
import { db } from "@solid-imager/backend/db";
import {
	submitBatchUpload,
	replayImportSubmission,
} from "@solid-imager/backend/services/import-submission-retry";
import { JobRepository } from "@solid-imager/backend/db/repositories";
import { initServices, prepareServer } from "../../infrastructure/bootstrap";
import { MediaService } from "@solid-imager/backend/services/media-service";
import { ServerMediaStorage } from "@solid-imager/backend/storage/server-media-storage";

const [root, sourceId, original, name, workId, mode] = process.argv.slice(2);
assert.match(root, /\/si-pg18-[^/]+$/);
assert.equal(process.env.DB_HOST, "127.0.0.1");
assert.equal(process.env.DB_POSTGRES_DRIVER, "bun-sql");
assert.equal(
	process.env.SOLID_IMAGER_JOB_TRANSFER_DIR,
	join(root, "transfers"),
);
const client = db.$client;
assert.ok(client instanceof SQL);
const [cluster] = await client`show data_directory`;
assert.equal(cluster.data_directory, join(root, "pgdata"));
function kill(): never {
	process.kill(process.pid, "SIGKILL");
	throw new Error("SIGKILL failed");
}
if (mode === "processing" || mode === "retry-processing") {
	await prepareServer();
	const config = services.getConfigService().getConfig();
	config.storage.thumbnailDir = join(root, "cache");
	config.jobs.enableAutoTagging = true;
	config.jobs.enableAutoCcipExtraction = false;
	config.jobs.enableAutoEmbeddingExtraction = false;
	const [ticket] = await JobRepository.claimPending(1, {
		includeTypes: ["processMedia"],
	});
	assert.equal(ticket.id, workId);
	assert.equal(ticket.attemptCount, mode === "processing" ? 1 : 2);
	const output: JobOutput = {};
	await processJob(ticket, undefined, output, processMediaTicket);
	const write = output.write;
	assert.ok(write);
	if (mode === "processing")
		output.write = async (tx, queue) => {
			await write(tx, queue);
			// Both thumbnails are visible. PostgreSQL still owns the open transaction.
			kill();
		};
	assert.equal(
		await JobRepository.finishAttempt(
			ticket.id,
			ticket.attemptCount,
			{ status: "completed", result: null },
			ticket.claimToken,
			output,
		),
		"completed",
	);
	await output.media?.cleanup();
	await client.close();
	process.exit(0);
}
if (mode === "resume") {
	await prepareServer();
	await JobRepository.requeueStaleInProgress();
	const [job] = await JobRepository.claimPending(1, {
		includeTypes: ["import_upload"],
	});
	assert.equal(job.id, workId);
	assert.equal(job.attemptCount, 2);
	const result = await replayImportSubmission(job);
	assert.equal(
		await JobRepository.finishAttempt(
			workId,
			2,
			{ status: "completed", result },
			job.claimToken,
		),
		"completed",
	);
	await client.close();
	process.exit(0);
}
initServices();
if (mode === "stage") ServerMediaStorage.getFileMetadata = async () => kill();
// Kill inside the transaction, after the real filesystem operation, without unwinding finally blocks.
const save = ServerMediaStorage.saveFile;
ServerMediaStorage.saveFile = async (base, file, options) => {
	const publish = options.publish;
	assert.ok(publish);
	return save(base, file, {
		...options,
		publish: async (info, commit) => {
			await publish(info, async (tx) => {
				await commit(tx);
				if (mode !== "committed") kill();
			});
			kill();
		},
	});
};
const file = new File([Bun.file(join(root, original + ".png"))], name, {
	type: "image/png",
});
const options = {
	sourceUrl: "https://example.org/recovered",
	description: "interrupted",
	autoIncrement: true,
};
if (workId) await submitBatchUpload(sourceId, workId, file, options);
else await MediaService.uploadMedia(sourceId, file, options);
throw new Error("Publication was not interrupted");
