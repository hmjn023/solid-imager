import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import {
	sourceExportJobPayloadSchema,
	sourceRestoreJobPayloadSchema,
	type Job,
	type JobOutput,
} from "@solid-imager/core/jobs";
import { services } from "~/infrastructure/service-registry";
import { BackupService } from "~/infrastructure/services/backup-service";
import {
	getArtifactMetadata,
	getArtifactPartialPath,
	isJobTransferPath,
	removeJobTransferFile,
} from "~/infrastructure/services/job-transfer-storage";
import {
	asDumpStream,
	webReadableToNodeStream,
} from "~/infrastructure/utils/stream-utils";

export async function processSourceExportJob(
	job: Job,
	output?: JobOutput,
): Promise<void> {
	if (!job.mediaSourceId) {
		throw new Error(`Job ${job.id} missing mediaSourceId`);
	}

	const payload = sourceExportJobPayloadSchema.assert(job.payload);
	const dump = await BackupService.createDump(job.mediaSourceId, payload.mode, {
		includeImages: payload.includeImages,
		jobId: job.id,
	});
	// A late attempt can clean up only its own staging file and artifact.
	const key = job.claimToken ? `${job.id}.${job.claimToken}` : job.id;
	const artifact = getArtifactMetadata(key, job.mediaSourceId, payload.mode);
	const partialPath = getArtifactPartialPath(key, payload.mode);
	let artifactCommitted = false;

	await fs.mkdir(path.dirname(artifact.path), { recursive: true });

	try {
		await pipeline(
			webReadableToNodeStream(asDumpStream(dump)),
			createWriteStream(partialPath, { flags: "wx" }),
		);
		await fs.rename(partialPath, artifact.path);
		artifactCommitted = true;

		const stat = await fs.stat(artifact.path);
		if (output)
			output.write = async (_tx, queue) =>
				queue.setArtifact(
					job.id,
					{ ...artifact, size: stat.size },
					job.claimToken,
				);
		else
			await services.getJobRepository().setArtifact(
				job.id,
				{
					...artifact,
					size: stat.size,
				},
				job.claimToken,
			);
	} catch (error) {
		if (artifactCommitted) {
			await removeJobTransferFile(artifact.path);
		}
		throw error;
	} finally {
		await removeJobTransferFile(partialPath);
	}
}

export async function processSourceRestoreJob(job: Job): Promise<unknown> {
	if (!job.mediaSourceId) {
		throw new Error(`Job ${job.id} missing mediaSourceId`);
	}

	const payload = sourceRestoreJobPayloadSchema.assert(job.payload);
	if (!isJobTransferPath(job.id, payload.inputPath)) {
		throw new Error("Invalid source restore input path");
	}

	// The input remains available across crash recovery. Only the worker that
	// commits the completed outcome may remove it.
	await fs.access(payload.inputPath);
	return payload.mode === "ndjson"
		? BackupService.importSourceNdjson(
				job.mediaSourceId,
				payload.inputPath,
				job,
			)
		: BackupService.importSourceTar(job.mediaSourceId, payload.inputPath, job);
}
