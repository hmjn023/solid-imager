import { implement, ORPCError } from "@orpc/server";
import { ResourceConflictError } from "@solid-imager/core/errors";
import {
	importsContract,
	type AppContractClient,
} from "@solid-imager/core/contract";
import {
	pendingImportJobSchema,
	downloadItemSchema,
} from "@solid-imager/core/media";
import type { ImportEvent } from "@solid-imager/core/events";
import { and, count, eq, inArray, sql, desc, ne } from "drizzle-orm";
import type * as ark from "@solid-imager/core/validation";
import { db } from "~/infrastructure/db";
import {
	activeRuns,
	dedicatedImports,
	addImportReceipts,
	decodeImport,
} from "@solid-imager/db";
import { importRequests } from "~/infrastructure/db/schema";
import { JobRepository } from "~/infrastructure/db/repositories";
import { notifyBatchState } from "~/infrastructure/events/batch-state";
import { RealtimeEventBus } from "~/infrastructure/events/realtime-event-bus";
import {
	processImportRequests,
	cancelImportRequestsAndNotify,
} from "~/infrastructure/services/import-queue-service";
import { logger } from "~/infrastructure/logger";
import type { BackupService } from "~/infrastructure/services/backup-service";

type BulkAddResult = Awaited<
	ReturnType<AppContractClient["imports"]["bulkAdd"]>
>;

/**
 * Helper to classify items into Restore (file exists) and Import (URL available)
 */
async function classifyBulkAddItems(
	items: ark.Output<typeof downloadItemSchema>[],
	backupService: typeof BackupService,
) {
	const restoreGroups = new Map<
		string,
		ark.Output<typeof downloadItemSchema>[]
	>();
	const importItems: ark.Output<typeof downloadItemSchema>[] = [];
	let skippedCount = 0;

	for (const item of items) {
		let handled = false;

		// Check for local file existence (Restore)
		if (item.filePath) {
			const sourceId = await backupService.findMediaSourceForFile(
				item.filePath,
			);
			if (sourceId) {
				const group = restoreGroups.get(sourceId) || [];
				group.push(item);
				restoreGroups.set(sourceId, group);
				handled = true;
			}
		}

		if (handled) {
			continue;
		}

		// Fallback: Check for URL (Import)
		if (!item.targetUrl && item.sourceUrls && item.sourceUrls.length > 0) {
			item.targetUrl = item.sourceUrls[0];
		}

		if (item.targetUrl) {
			// Archive identities only belong to the local restore path.
			importItems.push(downloadItemSchema.parse(item));
		} else {
			skippedCount++;
		}
	}

	return { restoreGroups, importItems, skippedCount };
}

/**
 * Bulk add handler logic.
 * Exported for testing purposes.
 */
export const bulkAddHandler = async ({
	input,
}: {
	input: { items: ark.Output<typeof downloadItemSchema>[] };
}) => {
	const { items } = input;
	if (items.length === 0) {
		return { addedCount: 0, skippedCount: 0, restoredCount: 0 };
	}

	const { BackupService } =
		await import("~/infrastructure/services/backup-service");

	const classification = await classifyBulkAddItems(items, BackupService);
	const { restoreGroups, importItems } = classification;
	let { skippedCount } = classification;

	let restoredCount = 0;
	const warnings = new Set<string>();

	// 2. Execute Restore
	for (const [sourceId, group] of restoreGroups) {
		try {
			const result = await BackupService.restoreSource(sourceId, group);
			restoredCount += result.processed;
			skippedCount += result.skipped;
			for (const warning of result.warnings ?? []) warnings.add(warning);
		} catch (error) {
			logger.warn(
				{ err: error, sourceId },
				"Failed to restore local import group",
			);
			skippedCount += group.length;
			warnings.add(
				`Could not restore ${group.length} items in source ${sourceId}.`,
			);
		}
	}

	// 3. Create Import Jobs
	const createdRequests: NonNullable<BulkAddResult["createdRequests"]> = [];
	if (importItems.length > 0) {
		const jobValues = importItems.map((item) => ({
			type: "import_request",
			status: "pending" as const,
			payload: { ...item, targetUrl: item.targetUrl ?? "" },
			updatedAt: new Date(),
		}));

		await db.transaction(async (tx) => {
			if (await dedicatedImports(tx)) {
				const added = await addImportReceipts(
					tx,
					jobValues.map((row) => row.payload),
				);
				createdRequests.push(...added);
				skippedCount += jobValues.length - added.length;
				return;
			}
			const chunkSize = 100;
			for (let i = 0; i < jobValues.length; i += chunkSize) {
				const created = await tx
					.insert(activeRuns)
					.values(jobValues.slice(i, i + chunkSize))
					.returning({
						id: activeRuns.id,
						targetUrl: sql<string>`${activeRuns.payload}->>'targetUrl'`,
					});
				createdRequests.push(...created);
			}
		});

		RealtimeEventBus.publishImport("import-request:created", {
			count: createdRequests.length,
		});
	}

	return {
		addedCount: createdRequests.length,
		skippedCount,
		restoredCount,
		...(warnings.size ? { warnings: [...warnings] } : {}),
		createdRequests,
	};
};

/**
 * Imports Router Implementation
 */
const os = implement(importsContract);

export const importsRouter = os.router({
	/**
	 * Bulk add items from Xtracter.
	 * Restores local files and creates import_request jobs for remote URLs.
	 */
	bulkAdd: os.bulkAdd.handler(bulkAddHandler),

	/**
	 * List pending import requests.
	 */
	listPending: os.listPending.handler(async () => {
		const pendingJobs = await db.transaction(async (tx) => {
			if (await dedicatedImports(tx))
				return tx
					.select({
						id: importRequests.id,
						payload: importRequests.input,
						createdAt: importRequests.createdAt,
					})
					.from(importRequests)
					.where(eq(importRequests.status, "pending"))
					.orderBy(desc(importRequests.createdAt), desc(importRequests.id));
			return tx
				.select({
					id: activeRuns.id,
					payload: activeRuns.payload,
					createdAt: activeRuns.createdAt,
				})
				.from(activeRuns)
				.where(
					and(
						eq(activeRuns.type, "import_request"),
						eq(activeRuns.status, "pending"),
					),
				)
				.orderBy(desc(activeRuns.createdAt), desc(activeRuns.id));
		});
		return pendingJobs.map((job) =>
			pendingImportJobSchema.parse({
				id: job.id,
				item: decodeImport(job.payload),
				createdAt: job.createdAt,
			}),
		);
	}),

	/**
	 * Count pending import requests without loading their payloads.
	 */
	countPending: os.countPending.handler(async () => {
		const [result] = await db.transaction(async (tx) =>
			(await dedicatedImports(tx))
				? tx
						.select({ count: count() })
						.from(importRequests)
						.where(eq(importRequests.status, "pending"))
				: tx
						.select({ count: count() })
						.from(activeRuns)
						.where(
							and(
								eq(activeRuns.type, "import_request"),
								eq(activeRuns.status, "pending"),
							),
						),
		);
		return { count: result?.count ?? 0 };
	}),

	existingRequestIds: os.existingRequestIds.handler(async ({ input }) => {
		if (!input.jobIds.length) return [];
		const rows = await db.transaction(async (tx) =>
			(await dedicatedImports(tx))
				? tx
						.select({ id: importRequests.id })
						.from(importRequests)
						.where(
							and(
								inArray(importRequests.id, input.jobIds),
								ne(importRequests.status, "cancelled"),
								sql`(${importRequests.canonicalId} is null or exists(select 1 from import_requests c where c.id=${importRequests.canonicalId} and c.status<>'cancelled'))`,
							),
						)
				: tx
						.select({ id: activeRuns.id })
						.from(activeRuns)
						.where(
							and(
								eq(activeRuns.type, "import_request"),
								inArray(activeRuns.id, input.jobIds),
							),
						),
		);
		return rows.map(({ id }) => id);
	}),

	/**
	 * Process selected import requests (Queue downloads).
	 */
	process: os.process.handler(async ({ input }) => {
		const { processedCount, batchId } = await processImportRequests(
			input.jobIds,
			input.targetSourceId,
		).catch((error) => {
			if (error instanceof ResourceConflictError)
				throw new ORPCError("CONFLICT", { message: error.message });
			throw error;
		});
		if (batchId)
			await notifyBatchState(JobRepository, batchId, { created: true });
		try {
			if (processedCount > 0)
				RealtimeEventBus.publishImport("import-request:processed", {
					processedCount,
				});
		} catch (error) {
			logger.error(
				{ err: error },
				"Failed to notify committed import approval",
			);
		}
		return { success: true, processedCount, batchId };
	}),

	/**
	 * Cancel/Delete import requests.
	 */
	cancel: os.cancel.handler(async ({ input }) => {
		await cancelImportRequestsAndNotify(input.jobIds);
		return { success: true };
	}),

	/**
	 * Real-time events stream for imports
	 */
	events: os.events.handler(async function* ({ signal }) {
		// Queue for events
		const queue: ImportEvent[] = [];
		let resolve: (() => void) | null = null;

		const onEvent = (payload: ImportEvent) => {
			queue.push(payload);
			if (resolve) {
				resolve();
				resolve = null;
			}
		};

		const unsubscribe = RealtimeEventBus.subscribeToImports(onEvent);

		try {
			while (!signal?.aborted) {
				if (queue.length === 0) {
					await new Promise<void>((r) => {
						const onAbort = () => {
							r();
						};
						if (signal) {
							signal.addEventListener("abort", onAbort, { once: true });
						}
						resolve = () => {
							if (signal) {
								signal.removeEventListener("abort", onAbort);
							}
							r();
						};
					});
				}

				while (queue.length > 0) {
					const item = queue.shift();
					if (item) {
						yield item;
					}
				}
			}
		} finally {
			unsubscribe();
		}
	}),
});
