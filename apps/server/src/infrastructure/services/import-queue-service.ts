import { RealtimeEventBus } from "../events/realtime-event-bus";
import { logger } from "~/infrastructure/logger";
import { and, asc, eq, inArray } from "drizzle-orm";
import { downloadItemSchema } from "@solid-imager/core/media";
import { getExecutor } from "~/infrastructure/db/executor";
import { DrizzleTransactionManager } from "~/infrastructure/db/transaction-manager";
import {
	activeRuns,
	dedicatedImports,
	selectedReceipts,
	decodeImport,
} from "@solid-imager/db";
import { importRequests } from "~/infrastructure/db/schema";
import { queueDownloadJobs } from "~/infrastructure/jobs/download-jobs";

/** The receipt owns approval. Its lock covers queue insertion and submission confirmation. */
export async function processImportRequests(
	jobIds: string[],
	targetSourceId: string,
): Promise<{ processedCount: number; batchId?: string }> {
	if (jobIds.length === 0) return { processedCount: 0 };
	return DrizzleTransactionManager.transaction(async (transaction) => {
		const executor = getExecutor(transaction);
		const dedicated = await dedicatedImports(executor);
		const pending = dedicated
			? await selectedReceipts(executor, jobIds)
			: await executor
					.select()
					.from(activeRuns)
					.where(
						and(
							inArray(activeRuns.id, jobIds),
							eq(activeRuns.type, "import_request"),
							eq(activeRuns.status, "pending"),
						),
					)
					.orderBy(asc(activeRuns.id))
					.for("update");
		if (pending.length === 0) return { processedCount: 0 };
		const { batchId } = await queueDownloadJobs(
			targetSourceId,
			pending.map((job) =>
				downloadItemSchema.assert(decodeImport(job.payload)),
			),
			{
				transaction,
				requestIds: pending.map((job) => job.id),
			},
		);
		if (dedicated) {
			await executor
				.update(importRequests)
				.set({
					status: "completed",
					targetSourceId,
					result: { status: "submitted", targetSourceId, batchId },
					updatedAt: new Date(),
				})
				.where(
					inArray(
						importRequests.id,
						pending.map((row) => row.id),
					),
				);
		} else
			await executor
				.update(activeRuns)
				.set({
					status: "completed",
					mediaSourceId: targetSourceId,
					result: {
						status: "submitted",
						targetSourceId,
						...(batchId ? { batchId } : {}),
					},
					finishedAt: new Date(),
					updatedAt: new Date(),
				})
				.where(
					and(
						inArray(
							activeRuns.id,
							pending.map((job) => job.id),
						),
						eq(activeRuns.type, "import_request"),
						eq(activeRuns.status, "pending"),
					),
				);
		return { processedCount: pending.length, batchId };
	});
}

/** A concurrent approval either commits first or makes this pending-only delete ineligible. */
export async function cancelImportRequests(
	jobIds: string[],
): Promise<string[]> {
	if (jobIds.length === 0) return [];
	return getExecutor().transaction(async (tx) => {
		if (await dedicatedImports(tx)) {
			const selected = await selectedReceipts(tx, jobIds);
			if (!selected.length) return [];
			const cancelled = await tx
				.update(importRequests)
				.set({ status: "cancelled", updatedAt: new Date() })
				.where(
					inArray(
						importRequests.id,
						selected.map((row) => row.id),
					),
				)
				.returning({ id: importRequests.id });
			return cancelled.map((row) => row.id);
		}
		const removed = await tx
			.delete(activeRuns)
			.where(
				and(
					inArray(activeRuns.id, jobIds),
					eq(activeRuns.type, "import_request"),
					eq(activeRuns.status, "pending"),
				),
			)
			.returning();
		return removed.map((job) => job.id);
	});
}

export async function cancelImportRequestsAndNotify(ids: string[]) {
	const jobIds = await cancelImportRequests(ids);
	try {
		if (jobIds.length > 0)
			RealtimeEventBus.publishImport("import-request:deleted", { jobIds });
	} catch (error) {
		logger.error(
			{ err: error },
			"Failed to notify committed import cancellation",
		);
	}
	return jobIds;
}
