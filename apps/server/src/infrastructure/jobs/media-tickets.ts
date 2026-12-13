import { setTimeout as delay } from "node:timers/promises";
import { and, eq, sql } from "drizzle-orm";
import {
	importWorkOwner,
	type Job,
	type JobOutput,
} from "@solid-imager/core/jobs";
import {
	mediaTaskSchema,
	type MediaProcessingClaim,
	type MediaTaskKind,
} from "@solid-imager/core/processing";
import { isRecord } from "@solid-imager/core/utils";
import { requireJobTransaction } from "@solid-imager/db";
import { activeRuns as jobs } from "@solid-imager/db";
import { mediaProcessingStates as states } from "@solid-imager/db/schema";
import { getExecutor, withJobExecutor } from "../db/executor";
import { MediaProcessingRepository as repo } from "../db/repositories";
import { services } from "../service-registry";
import { lockCurrentJob } from "./claim-guard";
import { workerJobSchema } from "./job-payloads";
import { mediaTask, prepare } from "./media-tasks";
import { shouldRetryJob } from "./job-retry";

// A ticket fixes batch membership and carries the existing cancellation/progress contract.
// Computation, input snapshots and publication are shared with standalone media tasks.
export async function processMediaTicket(
	job: Job,
	output: JobOutput,
	signal?: AbortSignal,
) {
	const parsed = workerJobSchema.safeParse(job);
	if (!parsed.success || !job.claimToken || !job.mediaSourceId) return false;
	const ticket = parsed.data;
	const targets: { mediaId: string; kind: MediaTaskKind }[] = [];
	switch (ticket.type) {
		case "processMedia":
			if (!ticket.payload.skipMetadataExtraction)
				targets.push({ mediaId: ticket.payload.mediaId, kind: "metadata" });
			targets.push({ mediaId: ticket.payload.mediaId, kind: "thumbnail" });
			break;
		case "generate_thumbnail":
			targets.push({ mediaId: ticket.payload.mediaId, kind: "thumbnail" });
			break;
		case "auto_tagging":
			targets.push({ mediaId: ticket.payload.mediaId, kind: "tagging" });
			break;
		case "extract_ccip_vector":
			for (const mediaId of new Set(
				ticket.payload.mediaIds ?? [ticket.payload.mediaId],
			))
				targets.push({ mediaId, kind: "ccip" });
			break;
		default:
			return false;
	}
	const config = () => services.getConfigService().getConfig();
	const token = job.claimToken;
	const sourceId = job.mediaSourceId;
	const owner = importWorkOwner(job);
	const cleanups: (() => Promise<void>)[] = [];
	const outputs: { claim: MediaProcessingClaim; result: JobOutput }[] = [];
	const claims: MediaProcessingClaim[] = [];
	const errors: unknown[] = [];
	let thumbnailError: string | undefined;
	const scope = and(
		eq(states.ticketId, job.id),
		eq(states.claimToken, token),
		eq(states.status, "in_progress"),
	);
	output.media = {
		cleanup: async () => {
			await Promise.all(cleanups.map((clean) => clean()));
		},
		heartbeat: async () => {
			for (const claim of claims) await repo.heartbeat(claim);
		},
		settle: async (transaction, status, error) => {
			const tx = requireJobTransaction(transaction);
			await tx
				.update(states)
				.set({
					status: status === "pending" ? "pending" : "failed",
					// Completed image imports cannot be retried as a whole. Allow a cache repair.
					...(status === "completed" && thumbnailError
						? { ticketId: null }
						: {}),
					lastError:
						status === "cancelled"
							? "Cancelled"
							: (error ?? thumbnailError ?? "Media attempt failed"),
					availableAt:
						status === "pending"
							? sql`(select available_at from ${jobs} where id=${job.id})`
							: null,
					claimToken: null,
					claimedAt: null,
					heartbeatAt: null,
					leaseExpiresAt: null,
					updatedAt: sql`clock_timestamp()`,
				})
				.where(scope);
		},
	};
	const grouped = ticket.type === "extract_ccip_vector" && targets.length > 1;
	const progress = !!job.parentId && !owner;
	for (const target of targets.sort((a, b) =>
		a.mediaId.localeCompare(b.mediaId),
	)) {
		signal?.throwIfAborted();
		try {
			const tryClaim = () =>
				getExecutor().transaction(async (tx) => {
					await lockCurrentJob(tx, job);
					const next = await repo.claimTicket(
						target.mediaId,
						mediaTask(target.kind, config()),
						job.id,
						token,
						tx,
					);
					if (!next) return null;
					const { modifiedAtEpoch, task } = next.input;
					if (next.input.sourceId !== sourceId)
						throw new Error("Media not found in source");
					if (isRecord(job.payload)) {
						if (
							job.payload.workRevision !== undefined &&
							job.payload.workRevision !== modifiedAtEpoch
						)
							throw new Error("Media changed after admission");
						if (
							task.kind === "ccip" &&
							job.payload.vectorRevision !== undefined &&
							job.payload.vectorRevision !==
								[task.model, task.embeddingVersion, modifiedAtEpoch].join("/")
						)
							throw new Error("Vector input changed after admission");
					}
					return next;
				});
			// Wait outside the transaction so the current owner can publish.
			let claim = await tryClaim();
			for (let wait = 100; !claim; wait = Math.min(wait * 2, 1000)) {
				await delay(wait, undefined, { signal });
				claim = await tryClaim();
			}
			claims.push(claim);
			const result: JobOutput = {};
			const force =
				ticket.type === "auto_tagging" || ticket.type === "extract_ccip_vector"
					? (ticket.payload.force ?? false)
					: true;
			const cleanup = await prepare(claim, result, undefined, force);
			if (cleanup) cleanups.push(cleanup);
			if (!result.write) throw new Error("Media processing produced no output");
			outputs.push({ claim, result });
		} catch (error) {
			const current = claims.at(-1);
			if (
				ticket.type === "processMedia" &&
				target.kind === "thumbnail" &&
				current?.input.task.kind === "thumbnail" &&
				current.input.mediaType === "image" &&
				!signal?.aborted
			) {
				thumbnailError = error instanceof Error ? error.message : String(error);
				continue;
			}
			errors.push(error);
			if (!grouped) break;
		}
	}
	const failure =
		errors.length > 1
			? new AggregateError(errors, "CCIP member extraction failed")
			: errors[0];
	if (progress && (!errors.length || !shouldRetryJob(job, failure))) {
		output.progress = grouped
			? { processed: outputs.length, failed: errors.length }
			: { processed: errors.length ? 0 : 1, failed: errors.length ? 1 : 0 };
	}
	if (!errors.length || grouped) {
		output.write = async (transaction, queue) => {
			const tx = requireJobTransaction(transaction);
			for (const { claim, result } of outputs) {
				const { task } = claim.input;
				const valid = () =>
					JSON.stringify(
						mediaTaskSchema.parse(mediaTask(task.kind, config())),
					) === JSON.stringify(task);
				let done = false;
				try {
					done =
						valid() &&
						(await withJobExecutor(tx, () =>
							repo.complete(claim, async (handle) => {
								await result.write?.(handle, queue);
								if (!valid())
									throw new Error("Processing configuration changed");
							}),
						));
				} catch (error) {
					// Only a filesystem failure in the thumbnail savepoint is optional.
					// Claim loss, input changes and database failures must still roll back the job.
					if (
						ticket.type !== "processMedia" ||
						task.kind !== "thumbnail" ||
						claim.input.mediaType !== "image" ||
						!isRecord(error) ||
						typeof error.syscall !== "string" ||
						![
							"rename",
							"link",
							"open",
							"unlink",
							"stat",
							"lstat",
							"write",
						].includes(error.syscall)
					)
						throw error;
					thumbnailError =
						error instanceof Error ? error.message : error.syscall;
					result.afterCommit = undefined;
					continue;
				}
				if (!done) {
					if (!grouped || !output.progress)
						throw new Error("Media claim superseded");
					output.progress.processed--;
					output.progress.failed++;
				}
			}
			if (ticket.type === "processMedia") {
				const input = claims[0].input;
				if (input.mediaType !== "image" && input.mediaType !== "video") return;
				const settings = config().jobs;
				const types = [
					...(settings.enableAutoTagging &&
					!ticket.payload.skipMetadataExtraction
						? ["auto_tagging"]
						: []),
					...(settings.enableAutoEmbeddingExtraction
						? ["extract_embedding_vector"]
						: []),
					...(settings.enableAutoCcipExtraction ? ["extract_ccip_vector"] : []),
				];
				for (const type of types)
					await queue.createIfUnique(
						{
							type,
							mediaSourceId: sourceId,
							payload: { mediaId: input.mediaId },
						},
						owner,
					);
			}
		};
		output.afterCommit = () => {
			for (const item of outputs) item.result.afterCommit?.();
		};
	}
	if (errors.length) throw failure;
	return true;
}
