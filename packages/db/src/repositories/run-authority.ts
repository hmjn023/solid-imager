import { countInconsistentBatches } from "./batch-runs";
import { eq, sql } from "drizzle-orm";
import { runAuthorities } from "../schema";
import type { DrizzleExecutor } from "../types";
import { authority } from "./import-authority";

// Consult catalogs only. Inspecting the retired relation itself would pollute
// the operator's baseline for unexpected reads during the observation period.
async function legacyStorage(tx: DrizzleExecutor) {
	const [row] = await tx.select({
		retired: sql<boolean>`t.relname='retired_jobs'`,
		relationId: sql<string>`t.oid::text`,
		scans: sql<string | null>`(s.seq_scan+s.idx_scan)::text`,
		writes: sql<string | null>`(s.n_tup_ins+s.n_tup_upd+s.n_tup_del)::text`,
		statsReset: sql<string | null>`d.stats_reset::text`,
		startedAt: sql<string>`pg_postmaster_start_time()::text`,
		tracking: sql<string>`current_setting('track_counts')`,
	}).from(sql`pg_class t join pg_stat_all_tables s on s.relid=t.oid
 join pg_stat_database d on d.datname=current_database()
 join public.run_authorities a on a.family='runtime'
 where t.relnamespace='public'::regnamespace and t.relkind='r'
 and t.relname in ('jobs','retired_jobs')
 and num_nonnulls(to_regclass('public.jobs'),to_regclass('public.retired_jobs'))=1
 and (t.relname='jobs' or a.authority='dedicated')
 and (select bool_and(dep.refobjid=case when a.authority='dedicated'
      then 'public.flow_runs'::regclass else t.oid end)
    from pg_rewrite r join pg_depend dep on dep.objid=r.oid
    where r.ev_class='public.active_runs'::regclass and dep.classid='pg_rewrite'::regclass
    and dep.refclassid='pg_class'::regclass and dep.refobjid<>r.ev_class)
 and exists (select 1 from pg_trigger where tgrelid=t.oid and tgname='mirror_runtime' and tgenabled in ('O','A'))`);
	if (!row)
		throw new Error("Verify legacy jobs storage and active_runs authority");
	return row;
}

export async function inspectRuntime(tx: DrizzleExecutor) {
	const state = await authority(tx, "runtime");
	const storage = await legacyStorage(tx);
	const inventory = await tx
		.select({
			type: sql<string>`type`,
			count: sql<number>`count(*)::int`,
			active: sql<number>`count(*) filter(where status in ('pending','in_progress'))::int`,
		})
		.from(sql`active_runs`)
		.groupBy(sql`type`)
		.orderBy(sql`type`);
	const inconsistentBatches = await countInconsistentBatches(tx);
	if (state.authority === "dedicated")
		return { state, storage, inventory, diff: null, inconsistentBatches };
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
		storage,
		inventory,
		diff: audit,
		inconsistentBatches,
	};
}

export async function switchRuntime(
	db: DrizzleExecutor,
	action: "prepare" | "activate" | "rollback" | "retire",
	expectedEpoch: number,
) {
	return db.transaction(async (tx) => {
		// Lock the projection first, so no statement may retain the previous rewrite plan.
		await tx.execute(
			sql`lock table public.active_runs,public.flow_runs,public.source_sync_runs in access exclusive mode nowait`,
		);
		const storage = await legacyStorage(tx);
		await tx.execute(
			storage.retired
				? sql`lock table public.retired_jobs in access exclusive mode nowait`
				: sql`lock table public.jobs in access exclusive mode nowait`,
		);
		const state = await authority(tx, "runtime", true);
		if (state.epoch !== expectedEpoch) throw new Error("Stale runtime epoch");
		if (storage.retired && action !== "rollback")
			throw new Error("Legacy jobs already retired");
		if (
			(action === "rollback" || action === "retire") !==
			(state.authority === "dedicated")
		)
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
				sql`claim_token is not null or (status='in_progress' and type not in ('bulk_tagging_parent','batch_ccip_parent','batch_embedding_parent','import_batch_parent','thumbnail_generation_parent','region_detection_parent','import_batch_target'))`,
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
		if (action === "retire") {
			if ((await authority(tx, "imports")).authority !== "dedicated")
				throw new Error("Activate imports first");
			const [remaining] = await tx
				.select({ id: sql<string>`id` })
				.from(sql`public.jobs`)
				.limit(1);
			if (remaining)
				throw new Error("Legacy jobs must be empty before retirement");
			await tx.execute(sql`alter table public.jobs rename to retired_jobs`);
		} else if (action === "activate") {
			// The runtime shadow excludes receipts, so its row diff alone cannot
			// justify clearing jobs if a stale receipt survived the imports cutover.
			const [receipt] = await tx
				.select({ id: sql<string>`id` })
				.from(sql`public.jobs`)
				.where(sql`type='import_request'`)
				.limit(1);
			if (receipt)
				throw new Error(
					"Reconcile remaining legacy receipts before activation",
				);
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
			if (storage.retired)
				await tx.execute(sql`alter table public.retired_jobs rename to jobs`);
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
				authority:
					action === "activate" || action === "retire" ? "dedicated" : "legacy",
				epoch,
				changedAt: sql`clock_timestamp()`,
			})
			.where(filter)
			.returning();
		if (result.authority === "legacy") {
			const { diff } = await inspectRuntime(tx);
			if (!diff || diff.changed || diff.missing || diff.extra)
				throw new Error("Run copy mismatch");
		}
		return result;
	});
}
