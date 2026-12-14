import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { DownloadItem } from "@solid-imager/core/media";
import { activeRuns } from "../run-storage";
import { normalizedPayloadExpression } from "./job-payload";
import type { DrizzleExecutor } from "../types";
/** Serialize approvals for the same destination before checking its active downloads. */
export async function lockActiveDownloadUrls(
	tx: Pick<DrizzleExecutor, "execute" | "select">,
	mediaSourceId: string,
	urls: string[],
): Promise<Set<string>> {
	const key = sql`hashtextextended('solid-imager:import-destination:' || ${mediaSourceId}::uuid::text, 0)`;
	await tx.execute(sql`SELECT pg_advisory_xact_lock(${key})`);
	if (urls.length === 0) return new Set();
	const targetUrl = sql<string>`${normalizedPayloadExpression()}->>'targetUrl'`;
	const active = await tx
		.select({ targetUrl })
		.from(activeRuns)
		.where(
			and(
				eq(activeRuns.mediaSourceId, mediaSourceId),
				eq(activeRuns.type, "downloadImage"),
				inArray(activeRuns.status, ["pending", "in_progress"]),
				isNull(activeRuns.cancelRequestedAt),
				inArray(targetUrl, urls),
			),
		);
	return new Set(active.map((job) => job.targetUrl));
}

/** Request-derived run IDs are stable across retries of the approval transaction. */
export async function reserveDownload(
	tx: DrizzleExecutor,
	mediaSourceId: string,
	input: DownloadItem,
	id?: string,
) {
	const insert = tx
		.insert(activeRuns)
		.values({ id, type: "downloadImage", mediaSourceId, payload: input });
	const rows = await (
		id
			? insert.onConflictDoNothing({ target: [activeRuns.id, activeRuns.type] })
			: insert
	).returning({ id: activeRuns.id });
	return rows.length;
}
