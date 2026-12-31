import { lockAiTickets } from "./media-processing-state-repository";
import {
	inferenceStages,
	readImportBatch,
	type PreparedAiJob,
	type PublicationQueue,
} from "@solid-imager/core/jobs";
import { and, eq, inArray, sql } from "drizzle-orm";
import { bindJsonb } from "../jsonb";
import { activeRuns as jobs } from "../run-storage";
import type { DrizzleExecutor } from "../types";

import { advanceImportProgress } from "./import-batch";
import { jobClock, publicationSettled } from "./job-lease";
import { extractRows } from "./run-mapper";

// Only handle clean, first-time image results. The ordinary single-job
// transaction owns cancellation, retries, lost claims.
export async function finishAiBatch(
	db: DrizzleExecutor,
	items: readonly PreparedAiJob[],
	queueFor: (tx: DrizzleExecutor) => PublicationQueue,
) {
	const first = items[0]?.job;
	if (!first?.parentId || !first.claimToken || items.length < 2) return false;
	const parentId = readImportBatch(first)?.importBatchId;
	const parentType = inferenceStages.find(
		(stage) => stage.types[0] === first.type,
	)?.parent;
	if (
		!parentType ||
		!parentId ||
		items.some(
			({ job }) =>
				job.type !== first.type ||
				job.attemptCount !== 1 ||
				job.claimToken !== first.claimToken ||
				readImportBatch(job)?.importBatchId !== parentId,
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
 AND jsonb_typeof(payload)='object' AND result IS NULL`;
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
				}
				for (const write of writes) await write();
				for (const ticket of tickets) ticket.verify();
				await release?.();
				const done =
					await tx.execute(sql`UPDATE active_runs SET status='completed',result=i.value,
 error=NULL, claim_token=NULL,lease_expires_at=NULL,finished_at=${jobClock},updated_at=${jobClock}
 FROM (VALUES ${inputs}) i(work,parent,value) WHERE ${current} RETURNING active_runs.id`);
				if (extractRows(done).length !== items.length) throw retrySingly;
				for (const { output } of items)
					await output.media?.settle(tx, "completed");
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
					parentType,
				);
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
