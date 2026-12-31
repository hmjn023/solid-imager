import { bindJsonb } from "../jsonb";
import type { ThumbnailSize } from "@solid-imager/core/thumbnails";
import { eq, sql, type SQLWrapper } from "drizzle-orm";
import { activeRuns } from "../run-storage";
import type { DrizzleExecutor } from "../types";

const batchTypes = {
	regions: ["region_detection_parent", "region_detection"],
	embedding: ["batch_embedding_parent", "extract_embedding_vector"],
	tagging: ["bulk_tagging_parent", "auto_tagging"],
	ccip: ["batch_ccip_parent", "extract_ccip_vector"],
	thumbnail: ["thumbnail_generation_parent", "generate_thumbnail"],
} as const;

type FixedMediaBatch =
	| {
			kind: "regions" | "ccip" | "tagging" | "embedding";
			mediaSourceId?: string;
			force?: boolean;
	  }
	| { kind: "thumbnail"; mediaSourceId?: string; size: ThumbnailSize };

/** Publish the parent, fixed items and stage work inside the caller's transaction.
 * matches must select media.id, source_id and file_name once per target.
 * active_runs routes the entire write to one authority, including during rollback.
 */
export async function createFixedMediaBatch(
	tx: Pick<DrizzleExecutor, "select" | "insert" | "update" | "execute">,
	input: FixedMediaBatch,
	matches: SQLWrapper,
	resume?: {
		id: string;
		excluded: string[];
		checkpoint: { processed: number; failed: number; cursor?: string };
	},
) {
	const [type, work] = batchTypes[input.kind];
	const params =
		input.kind === "thumbnail"
			? { size: input.size }
			: { force: input.force ?? false };
	// Bind scalars, since Bun.SQL serializes a string bound directly as jsonb again.
	const workOptions =
		input.kind === "thumbnail"
			? sql`jsonb_build_object('size',${input.size}::int)`
			: sql`jsonb_build_object('force',${input.force ?? false}::boolean)`;
	const parent =
		resume ??
		(
			await tx
				.insert(activeRuns)
				.values({
					type,
					mediaSourceId: input.mediaSourceId,
					status: "in_progress",
					payload: { total: 0, processed: 0, failed: 0 },
				})
				.returning()
		)[0];
	await tx.execute(sql`
			WITH target_rows AS (
				INSERT INTO active_runs (type, parent_id, source_id, status, payload)
				SELECT 'import_batch_target', ${parent.id}::uuid, m.source_id, 'in_progress',
					jsonb_build_object('mediaId', m.id, 'label', m.file_name)
				FROM (${matches}) m
 ${resume ? sql`where not exists(select 1 from jsonb_array_elements_text(${bindJsonb(resume.excluded)}) seen where seen.value::uuid=m.id)` : sql.empty()} ORDER BY m.id RETURNING id, source_id, payload
			)
			INSERT INTO active_runs (type, parent_id, source_id, payload)
			SELECT ${work}, id, source_id, ${workOptions} || jsonb_build_object(
				'mediaId',payload->>'mediaId',
				'importTargetId',id,'importBatchId',${parent.id}::uuid
			) FROM target_rows ${input.kind === "thumbnail" ? sql`on conflict do nothing` : sql.empty()}
		`);
	if (input.kind === "thumbnail")
		await tx.execute(
			sql`delete from active_runs t where parent_id=${parent.id} and not exists (select 1 from active_runs w where w.parent_id=t.id)`,
		);
	const [items] = await tx
		.select({
			total: sql<number>`count(*)::int`,
			processed: sql<number>`count(*) filter(where status='completed')::int`,
			failed: sql<number>`count(*) filter(where status='failed')::int`,
			cancelled: sql<number>`count(*) filter(where status='cancelled')::int`,
		})
		.from(activeRuns)
		.where(eq(activeRuns.parentId, parent.id));
	const checkpoint = resume?.checkpoint;
	const processed = items.processed + (checkpoint?.processed ?? 0);
	const failed = items.failed + (checkpoint?.failed ?? 0);
	const total =
		items.total + (checkpoint?.processed ?? 0) + (checkpoint?.failed ?? 0);
	const cancelled = items.cancelled;
	const open = processed + failed + cancelled < total;
	await tx
		.update(activeRuns)
		.set({
			payload: {
				itemized: true,
				...params,
				total,
				processed,
				failed,
				...(cancelled && { cancelled }),
				...(checkpoint && { checkpoint }),
			},
			status: open
				? "in_progress"
				: failed
					? "failed"
					: cancelled
						? "cancelled"
						: "completed",
			finishedAt: open ? null : new Date(),
		})
		.where(eq(activeRuns.id, parent.id));
	return { id: parent.id, total };
}

// Check fixed batches on both sides of cutover through the active projection.
// A matching counter alone cannot prove that every item still owns its work.
export async function countInconsistentBatches(
	tx: Pick<DrizzleExecutor, "select">,
) {
	const expectedWork = sql.join(
		Object.values(batchTypes).map(
			([parent, work]) => sql`when ${parent} then ${work}::text`,
		),
		sql` `,
	);
	const [row] = await tx.select({ broken: sql<number>`count(*)::int` })
		.from(sql`(
			select p.id, p.payload, p.status, case p.type ${expectedWork} end as work_type
			from active_runs p
			where (p.type='import_batch_parent' and p.status='in_progress')
				or (p.type='batch_embedding_parent' and (p.status='in_progress' or p.payload ? 'total'))
				or (p.type in ('bulk_tagging_parent','batch_ccip_parent','thumbnail_generation_parent','region_detection_parent')
					and p.payload->>'itemized'='true')
		) p cross join lateral (
			select count(*) as total,
				count(*) filter(where i.status='completed') as processed,
				count(*) filter(where i.status='failed') as failed,
				count(*) filter(where i.status='cancelled') as cancelled,
				count(distinct i.payload->>'mediaId') as distinct_media,
				bool_or(p.work_type is not null and (
					i.type<>'import_batch_target' or i.status='pending' or (
						select count(*)<>1 or not coalesce(bool_and(
							w.type=p.work_type and w.source_id is not distinct from i.source_id
                            and (w.source_id is not null or i.status in ('completed','failed','cancelled'))
							and w.payload->>'importBatchId'=p.id::text
							and w.payload->>'importTargetId'=i.id::text
							and w.payload->>'mediaId'=i.payload->>'mediaId'
							and (case when w.status='pending' then 'in_progress'::job_status else w.status end)=i.status
						),false)
						from active_runs w where w.parent_id=i.id
					)
				)) as invalid
			from active_runs i where i.parent_id=p.id
		) actual cross join lateral (
 select coalesce((p.payload#>>'{checkpoint,processed}')::int,0) as processed,coalesce((p.payload#>>'{checkpoint,failed}')::int,0) as failed
 ) saved`).where(sql`
			p.payload->>'collecting'='true'
			or (p.payload->>'total') is distinct from (actual.total+saved.processed+saved.failed)::text
			or coalesce(p.payload->>'processed','0')<>(actual.processed+saved.processed)::text
			or coalesce(p.payload->>'failed','0')<>(actual.failed+saved.failed)::text
			or coalesce(p.payload->>'cancelled','0')<>actual.cancelled::text
			or (p.work_type is not null and (
				actual.invalid or actual.distinct_media<>actual.total
				or (p.status='in_progress') is distinct from (actual.total>actual.processed+actual.failed+actual.cancelled)
				or (p.status='completed' and (actual.processed<>actual.total or saved.failed>0))
			))`);
	return row.broken;
}
