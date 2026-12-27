import { activeRuns } from "@solid-imager/db";
import {
	importRequests as receipt,
	runAuthorities,
} from "@solid-imager/db/schema";
import { and, eq, exists, isNull, sql } from "drizzle-orm";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

// Before cutover import_requests is a shadow. Use one snapshot for both stores,
// and project only public receipt metadata, never the private request input.
function jobHistory(includeAliases: boolean) {
	const query = new QueryBuilder();
	const canonical = alias(receipt, "canonical");
	const status = sql`coalesce(${canonical.status}, ${receipt.status})`;
	const updated = sql`coalesce(${canonical.updatedAt}, ${receipt.updatedAt})`;
	const dedicated = query
		.select({ family: runAuthorities.family })
		.from(runAuthorities)
		.where(
			and(
				eq(runAuthorities.family, "imports"),
				eq(runAuthorities.authority, "dedicated"),
			),
		);
	const receipts = query
		.select({
			id: receipt.id,
			type: sql<string>`'import_request'::text`.as(activeRuns.type.name),
			mediaSourceId: sql<
				string | null
			>`coalesce(${canonical.targetSourceId},${receipt.targetSourceId})`.as(
				activeRuns.mediaSourceId.name,
			),
			status: sql<
				typeof activeRuns.$inferSelect.status
			>`(case when ${status}='blocked' then 'failed' else ${status} end)::job_status`.as(
				activeRuns.status.name,
			),
			payload: sql`null::jsonb`.as(activeRuns.payload.name),
			result:
				sql`jsonb_build_object('batchId',coalesce(${canonical.result},${receipt.result})->>'batchId')`.as(
					activeRuns.result.name,
				),
			error: sql<null>`null::text`.as(activeRuns.error.name),
			createdAt: receipt.createdAt,
			updatedAt: sql<Date>`${updated}`.as(activeRuns.updatedAt.name),
			parentId: sql<null>`null::uuid`.as(activeRuns.parentId.name),
			cancelRequestedAt: sql<null>`null::timestamp`.as(
				activeRuns.cancelRequestedAt.name,
			),
			cancelledAt: sql<null>`null::timestamp`.as(activeRuns.cancelledAt.name),
			attemptCount: sql<number>`0`.as(activeRuns.attemptCount.name),
			claimToken: sql<null>`null::uuid`.as(activeRuns.claimToken.name),
			leaseExpiresAt: sql<null>`null::timestamptz`.as(
				activeRuns.leaseExpiresAt.name,
			),
			availableAt: sql<null>`null::timestamptz`.as(activeRuns.availableAt.name),
			retryCount: sql<number>`0`.as(activeRuns.retryCount.name),
			startedAt: sql<null>`null::timestamp`.as(activeRuns.startedAt.name),
			finishedAt:
				sql<Date | null>`case when ${status}='completed' then ${updated} end`.as(
					activeRuns.finishedAt.name,
				),
			artifactPath: sql<null>`null::text`.as(activeRuns.artifactPath.name),
			artifactFileName: sql<null>`null::text`.as(
				activeRuns.artifactFileName.name,
			),
			artifactContentType: sql<null>`null::text`.as(
				activeRuns.artifactContentType.name,
			),
			artifactSize: sql<null>`null::bigint`.as(activeRuns.artifactSize.name),
			artifactExpiresAt: sql<null>`null::timestamp`.as(
				activeRuns.artifactExpiresAt.name,
			),
		})
		.from(receipt)
		.leftJoin(canonical, eq(receipt.canonicalId, canonical.id))
		.where(
			and(
				exists(dedicated),
				// Cancellation used to delete the receipt. Aliases remain addressable
				// by their original ID but must not inflate the queue or badge.
				sql`${status} not in ('cancelled','alias')`,
				includeAliases ? undefined : isNull(receipt.canonicalId),
			),
		);
	return query.select().from(activeRuns).unionAll(receipts).as("job_history");
}
export const listedJobs = jobHistory(false);
export const addressableJobs = jobHistory(true);
