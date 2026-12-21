import { lockAiTickets } from "./media-processing-state-repository";
import {
	readImportBatch,
	type PreparedAiJob,
	type PublicationQueue,
} from "@solid-imager/core/jobs";
import { and, eq, inArray, sql } from "drizzle-orm";
import { bindJsonb } from "../jsonb";
import { activeRuns as jobs } from "../run-storage";
import type { DrizzleExecutor } from "../types";
import { finishBatchWith } from "./batch-progress";
import { advanceImportProgress } from "./import-batch";
import { jobClock, publicationSettled } from "./job-lease";
import { extractRows } from "./run-mapper";

// Only handle clean, first-time image results. The ordinary single-job
// transaction owns cancellation, retries, legacy progress and lost claims.
export async function finishAiBatch(
	db: DrizzleExecutor,
	items: readonly PreparedAiJob[],
	queueFor: (tx: DrizzleExecutor) => PublicationQueue,
) {
	const first = items[0]?.job;
	if (!first?.parentId || !first.claimToken || items.length < 2) return false;
	const embedding = first.type === "extract_embedding_vector";
	const parentId = embedding
		? readImportBatch(first)?.importBatchId
		: first.parentId;
	const parentType = embedding
		? "batch_embedding_parent"
		: first.type === "auto_tagging"
			? "bulk_tagging_parent"
			: first.type === "extract_ccip_vector"
				? "batch_ccip_parent"
				: null;
	if (
		!parentType ||
		!parentId ||
		items.some(
			({ job, output }) =>
				job.type !== first.type ||
				job.attemptCount !== 1 ||
				job.claimToken !== first.claimToken ||
				(embedding
					? readImportBatch(job)?.importBatchId !== parentId
					: job.parentId !== parentId ||
						output.progress?.processed !== 1 ||
						output.progress.failed !== 0),
		)
	)
		return false;
	const inputs = sql.join(
		items.map(
			({ job, result }) =>
				sql`(${job.id}::uuid,${job.parentId}::uuid,${bindJsonb(result ?? null)})`,
		),
		sql`,`,
	);
	const current = sql`active_runs.id=i.work AND active_runs.parent_id=i.parent AND active_runs.type=${first.type}
 AND active_runs.status='in_progress' AND attempt_count=1 AND claim_token=${first.claimToken}::uuid
 AND lease_expires_at>clock_timestamp() AND cancel_requested_at IS NULL AND ${publicationSettled}
 AND jsonb_typeof(payload)='object' AND NOT (payload ? 'batchOutcome') AND result IS NULL`;
	const retrySingly = new Error("Settle AI attempts individually");
	try {
		return await db.transaction(async (tx) => {
			try {
				const locked = await tx.execute(
					sql`SELECT active_runs.id FROM active_runs JOIN (VALUES ${inputs}) i(work,parent,value) ON ${current} ORDER BY active_runs.id FOR UPDATE OF active_runs`,
				);
				if (extractRows(locked).length !== items.length) throw retrySingly;
				const tickets = items.flatMap(({ job, output }) => {
					const ai = output.media?.ai;
					if (!ai) return [];
					if (
						ai.claim.ticketId !== job.id ||
						ai.claim.claimToken !== job.claimToken
					)
						throw retrySingly;
					return [ai];
				});
				if (tickets.length && tickets.length !== items.length)
					throw retrySingly;
				const release = tickets.length
					? await lockAiTickets(
							tx,
							tickets.map((t) => t.claim),
						)
					: undefined;
				const writes: (() => Promise<void>)[] = [];
				const queue = queueFor(tx);
				queue.beforeSettlement = (write) => writes.push(() => write(tx));
				for (const { output } of items) {
					const ticket = output.media?.ai;
					if (ticket) {
						ticket.verify();
						await ticket.write(tx, queue);
					} else await output.write?.(tx, queue);
					if (output.progress?.failed) throw retrySingly;
				}
				for (const write of writes) await write();
				for (const ticket of tickets) ticket.verify();
				await release?.();
				const done =
					await tx.execute(sql`UPDATE active_runs SET status='completed',result=i.value,
 payload=${embedding ? sql`payload` : sql`payload || '{"batchOutcome":{"attempt":1,"processed":1,"failed":0}}'::jsonb`},
 error=NULL, claim_token=NULL,lease_expires_at=NULL,finished_at=${jobClock},updated_at=${jobClock}
 FROM (VALUES ${inputs}) i(work,parent,value) WHERE ${current} RETURNING active_runs.id`);
				if (extractRows(done).length !== items.length) throw retrySingly;
				for (const { output } of items)
					await output.media?.settle(tx, "completed");
				if (embedding) {
					const targets = items
						.map(({ job }) => job.parentId)
						.filter((id): id is string => !!id);
					const rows = await tx
						.update(jobs)
						.set({
							status: "completed",
							updatedAt: jobClock,
							finishedAt: jobClock,
						})
						.where(
							and(
								inArray(jobs.id, targets),
								eq(jobs.type, "import_batch_target"),
								eq(jobs.status, "in_progress"),
								eq(jobs.parentId, parentId),
								sql`NOT EXISTS (SELECT 1 FROM active_runs sibling WHERE sibling.parent_id=active_runs.id AND sibling.status<>'completed')`,
							),
						)
						.returning({ id: jobs.id });
					if (rows.length !== items.length) throw retrySingly;
					await advanceImportProgress(
						tx,
						parentId,
						"processed",
						items.length,
						"batch_embedding_parent",
					);
				} else {
					const updated = await tx
						.update(jobs)
						.set({
							payload: sql`jsonb_set(payload,'{processed}',to_jsonb(coalesce((payload->>'processed')::int,0)+${items.length}::int))`,
							updatedAt: jobClock,
						})
						.where(
							and(
								eq(jobs.id, parentId),
								eq(jobs.status, "in_progress"),
								eq(jobs.type, parentType),
								sql`jsonb_typeof(payload)='object'`,
							),
						)
						.returning({ id: jobs.id });
					if (!updated.length) throw retrySingly;
					await finishBatchWith(tx, parentId);
				}
				return true;
			} catch {
				// A failure inside this callback rolls back all outputs. Never retry an
				// ambiguous COMMIT failure from outside the callback.
				throw retrySingly;
			}
		});
	} catch (error) {
		if (error === retrySingly) return false;
		throw error;
	}
}
