import {
	auditImportRequests,
	authority,
	inspectRuntime,
	type DrizzleExecutor,
} from "@solid-imager/db";
import { sql } from "drizzle-orm";
import { destinationFor } from "./run-inventory";

/** Keep audit records aggregate-only. Never scan retired_jobs to measure its use. */
export async function auditRuns(tx: DrizzleExecutor) {
	const runtime = await inspectRuntime(tx);
	const state = await authority(tx, "imports");
	const diff =
		state.authority === "legacy" ? await auditImportRequests(tx) : null;
	const archive = await tx
		.select({
			family: sql<string>`family`,
			epoch: sql<number>`epoch`,
			type: sql<string>`original->>'type'`,
			count: sql<number>`count(*)::int`,
		})
		.from(sql`legacy_run_archive`)
		.groupBy(sql`1,2,3`)
		.orderBy(sql`1,2,3`);
	const [sync] = await tx
		.select({
			sources: sql<number>`count(*)::int`,
			pending: sql<number>`count(*) filter(where completed<generation)::int`,
			claimed: sql<number>`count(claim_token)::int`,
			changes: sql<number>`(select count(*)::int from source_sync_changes)`,
		})
		.from(sql`source_sync_runs`);
	const [snapshot] = await tx
		.select({
			observedAt: sql<string>`transaction_timestamp()::text`,
			receipts: sql<number>`count(*)::int`,
		})
		.from(sql`import_requests`);
	return {
		observedAt: snapshot.observedAt,
		imports: { state, diff, receipts: snapshot.receipts },
		runtime: {
			...runtime,
			inventory: runtime.inventory.map((row) => ({
				...row,
				destination: destinationFor(row.type),
			})),
		},
		archive: archive.map((row) => ({
			...row,
			destination: destinationFor(row.type),
		})),
		sync,
	};
}
