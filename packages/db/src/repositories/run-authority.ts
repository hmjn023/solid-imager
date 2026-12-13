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
		diff: state.authority === "legacy" ? audit : null,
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
			sql`lock table active_runs,jobs,flow_runs in access exclusive mode nowait`,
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
		const [busy] = await tx
			.select({ id: sql<string>`id` })
			.from(sql`active_runs`)
			.where(
				sql`claim_token is not null or (status='in_progress' and type not in ('bulk_tagging_parent','batch_ccip_parent','batch_embedding_parent','import_batch_parent','thumbnail_generation_parent','import_batch_target'))`,
			)
			.limit(1);
		if (busy) throw new Error("Drain running work before changing authority");
		const filter = eq(runAuthorities.family, "runtime");
		const epoch = state.epoch + 1;
		const moving = () =>
			tx.update(runAuthorities).set({ authority: "moving" }).where(filter);
		if (action === "activate") {
			const { diff } = await inspectRuntime(tx);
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
