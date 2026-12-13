import { eq, sql } from "drizzle-orm";
import { runAuthorities } from "../schema";
import type { DrizzleExecutor } from "../types";
import { authority } from "./import-authority";

export async function inspectRuntime(tx: DrizzleExecutor) {
	const state = await authority(tx, "runtime");
	const inventory = await tx
		.select({
			type: sql<string>`type`,
			count: sql<number>`count(*)::int`,
			active: sql<number>`count(*) filter(where status in ('pending','in_progress'))::int`,
		})
		.from(sql`active_runs`)
		.groupBy(sql`type`)
		.orderBy(sql`type`);
	const [health] = await tx.select({
		broken: sql<number>`count(*)::int`,
	}).from(sql`active_runs p left join lateral (
 select count(*) as total,count(*) filter(where status='completed') as processed,
 count(*) filter(where status='failed') as failed,count(*) filter(where status='cancelled') as cancelled
 from active_runs i where i.parent_id=p.id and i.type='import_batch_target'
 ) actual on true`).where(sql`p.status='in_progress'
 and (p.type in ('import_batch_parent','batch_embedding_parent') or p.payload->>'itemized'='true')
 and (p.payload->>'collecting'='true' or (p.payload->>'total') is distinct from actual.total::text
 or coalesce(p.payload->>'processed','0')<>actual.processed::text
 or coalesce(p.payload->>'failed','0')<>actual.failed::text
 or coalesce(p.payload->>'cancelled','0')<>actual.cancelled::text)`);
	const inconsistentBatches = health.broken;
	if (state.authority === "dedicated")
		return { state, inventory, diff: null, inconsistentBatches };
	const [audit] = await tx
		.select({
			missing: sql<number>`count(*) filter(where f.id is null)::int`,
			extra: sql<number>`count(*) filter(where j.id is null)::int`,
			changed: sql<number>`count(*) filter(where f.id is not null and j.id is not null and to_jsonb(f) is distinct from to_jsonb(j))::int`,
		})
		.from(
			sql`(select * from jobs where type<>'import_request') j full join flow_runs f using(id)`,
		);
	return {
		state,
		inventory,
		diff: audit,
		inconsistentBatches,
	};
}

export async function switchRuntime(
	db: DrizzleExecutor,
	action: "prepare" | "activate" | "rollback",
	expectedEpoch: number,
) {
	return db.transaction(async (tx) => {
		// Lock the projection first, so no statement may retain the previous rewrite plan.
		await tx.execute(
			sql`lock table active_runs,jobs,flow_runs,source_sync_runs in access exclusive mode nowait`,
		);
		const state = await authority(tx, "runtime", true);
		if (state.epoch !== expectedEpoch) throw new Error("Stale runtime epoch");
		if ((action === "rollback") !== (state.authority === "dedicated"))
			throw new Error("Invalid authority transition");
		if (
			action === "activate" &&
			(state.epoch === 0 ||
				(await authority(tx, "imports")).authority !== "dedicated")
		)
			throw new Error("Prepare runtime and activate imports first");
		const [scan] = await tx
			.select({ source: sql<string>`source_id` })
			.from(sql`source_sync_runs`)
			.where(sql`lease_expires_at>clock_timestamp()`)
			.limit(1);
		if (scan) throw new Error("Drain directory scans first");
		const [busy] = await tx
			.select({ id: sql<string>`id` })
			.from(sql`active_runs`)
			.where(
				sql`claim_token is not null or (status='in_progress' and type not in ('bulk_tagging_parent','batch_ccip_parent','batch_embedding_parent','import_batch_parent','thumbnail_generation_parent','import_batch_target'))`,
			)
			.limit(1);
		if (busy) throw new Error("Drain running work before changing authority");
		const report = action === "prepare" ? null : await inspectRuntime(tx);
		if (report?.inconsistentBatches)
			throw new Error("Reconcile batch counts before switching");
		const filter = eq(runAuthorities.family, "runtime");
		const epoch = state.epoch + 1;
		const moving = () =>
			tx.update(runAuthorities).set({ authority: "moving" }).where(filter);
		if (action === "activate") {
			const diff = report?.diff;
			if (!diff || diff.changed || diff.missing || diff.extra)
				throw new Error("Run shadow mismatch");
			await moving();
			await tx.execute(
				sql`insert into legacy_run_archive(family,epoch,id,original) select 'runtime',${epoch},j.id,to_jsonb(j) from jobs j`,
			);
			await tx.execute(sql`delete from jobs`);
			await tx.execute(
				sql`create or replace view active_runs as select * from flow_runs`,
			);
		} else if (action === "rollback") {
			await moving();
			await tx.execute(sql`insert into jobs select * from flow_runs`);
			await tx.execute(
				sql`create or replace view active_runs as select * from jobs`,
			);
		} else {
			await moving();
			await tx.execute(sql`delete from flow_runs`);
			await tx.execute(
				sql`insert into flow_runs select * from jobs where type<>'import_request'`,
			);
		}
		const [result] = await tx
			.update(runAuthorities)
			.set({
				authority: action === "activate" ? "dedicated" : "legacy",
				epoch,
				changedAt: sql`clock_timestamp()`,
			})
			.where(filter)
			.returning();
		if (action !== "activate") {
			const { diff } = await inspectRuntime(tx);
			if (!diff || diff.changed || diff.missing || diff.extra)
				throw new Error("Run copy mismatch");
		}
		return result;
	});
}
