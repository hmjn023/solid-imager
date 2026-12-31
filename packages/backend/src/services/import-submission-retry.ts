import "@solid-imager/core/ark-config";
import { checkpointJob, withClaimWrite } from "../jobs/claim-guard";
import { retryPayload } from "../jobs/job-payloads";

import path from "node:path";

import { type } from "arktype";
import {
	importWorkOwner,
	readImportBatch,
	type JobOutput,
	type Job,
} from "@solid-imager/core/jobs";
import { type UploadMediaRequest } from "@solid-imager/core/media";
import { localConnectionSchema } from "@solid-imager/core/sources";

import {
	DrizzleSourceRepository,
	JobRepository,
	MediaRepository,
} from "../db/repositories";

import { runImportSubmission } from "./import-submission";
import {
	getInputPath,
	JobArtifactTtlMs,
	persistJobInput,
	removeJobTransferFile,
} from "./job-transfer-storage";
import { MediaProcessingService } from "./media-processing-service";
import { MediaService } from "./media-service";

const inputKey = (id: string, attempt: number) => `${id}-${attempt}`;
const legacyTargetLabelSchema = type({ label: "string" });

export async function isUploadBatchCancelled(sourceId: string, id: string) {
	const job = await JobRepository.findById(id);
	if (
		job?.mediaSourceId !== sourceId ||
		job.type !== "import_upload" ||
		job.status !== "cancelled"
	)
		return false;
	const batch = readImportBatch(job);
	return !!(
		batch &&
		(await JobRepository.findById(batch.importBatchId))?.cancelRequestedAt
	);
}

/** Keep a disk-backed input until this upload is committed or transfer storage expires. */
export async function submitBatchUpload(
	sourceId: string,
	id: string,
	file: File,
	options: UploadMediaRequest,
) {
	return runImportSubmission(
		sourceId,
		id,
		"import_upload",
		async (owner, reservation, output) => {
			const previous = retryPayload.assert(reservation.payload).uploadInput;
			const originalOptions = previous?.options ?? {
				...options,
				filename: options.filename ?? file.name,
			};
			const input = {
				attempt: owner.attempt,
				expiresAt: Date.now() + JobArtifactTtlMs,
				name: file.name,
				mime: file.type,
				options: originalOptions,
			};
			const storedPath = await persistJobInput(
				inputKey(id, owner.attempt),
				"upload",
				file,
			);
			retainUpload(output, storedPath);
			await checkpointJob(reservation, { uploadInput: input });
			return MediaService.uploadMedia(
				sourceId,
				file,
				originalOptions,
				owner,
				(work) => withClaimWrite(reservation, work),
			);
		},
	);
}

export async function replayImportSubmission(job: Job, output: JobOutput) {
	const owner = importWorkOwner(job);
	if (!owner || !job.mediaSourceId) throw new Error("Missing import target");
	const sourceId = job.mediaSourceId;
	const payload = retryPayload.assert(job.payload);
	if (job.type === "import_register") {
		const source = await DrizzleSourceRepository.findById(job.mediaSourceId);
		if (source?.type !== "local")
			throw new Error("Local import source unavailable");
		const basePath = localConnectionSchema.assert(source.connectionInfo).path;
		let relativePath = payload.relativePath;
		if (!relativePath) {
			// Older scan reservations stored only the basename. Resolve it only if unique.
			const target = await JobRepository.findById(owner.importTargetId);
			const { label } = legacyTargetLabelSchema.assert(target?.payload);
			const { scanFiles } = await import("./directory-sync-service");
			for await (const candidate of scanFiles(basePath)) {
				if (path.basename(candidate) !== label) continue;
				if (relativePath)
					throw new Error("Ambiguous file in legacy directory import");
				relativePath = candidate;
			}
		}
		if (!relativePath) throw new Error("Import file unavailable");
		const filePath = relativePath;
		const existing = await MediaRepository.findByPath(source.id, filePath);
		if (existing) {
			await JobRepository.createIfUnique(
				{
					type: "processMedia",
					mediaSourceId: source.id,
					payload: { mediaId: existing.id, sourcePath: basePath },
				},
				owner,
			);
		} else
			await withClaimWrite(job, () =>
				MediaProcessingService.registerAndProcess(
					source.id,
					filePath,
					undefined,
					owner,
				),
			);
		return;
	}
	if (!payload.uploadInput) throw new Error("Upload input unavailable");
	const input = payload.uploadInput;
	const filePath = getInputPath(inputKey(job.id, input.attempt), "upload");
	retainUpload(output, filePath);
	const blob = Bun.file(filePath);
	if (!(await blob.exists())) {
		// Storage may have expired since the retry was queued. Hand this work back
		// to the uploader without releasing the batch's preparation barrier.
		output.awaitingFile = true;
		return;
	}
	const result = await MediaService.uploadMedia(
		sourceId,
		new File([blob], input.name, { type: input.mime }),
		input.options,
		owner,
		(work) => withClaimWrite(job, work),
	);
	return { skipped: !result.success };
}

function retainUpload(output: JobOutput, path: string) {
	output.afterSettlement = async (status) => {
		if (status === "completed" || status === "cancelled")
			await removeJobTransferFile(path);
	};
}
