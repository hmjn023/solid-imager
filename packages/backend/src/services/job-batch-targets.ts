import {
	batchTargetsSchema,
	legacyBatchTargetType,
	importAiStages,
	type ImportWorkProgress,
	type JobStatus,
} from "@solid-imager/core/jobs";
import { and, asc, count, eq, inArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db";
import { activeRuns as jobs } from "@solid-imager/db";
import { medias } from "../db/schema";

const IMPORT_WORK_STAGES = [
	["downloadImage", "import_upload", "import_register"],
	["processMedia"],
	...importAiStages,
] as const;
const IMPORT_TARGET_PROGRESS_UNITS = IMPORT_WORK_STAGES.length + 1;

const JOB_TERMINAL_STATUSES = ["completed", "failed", "cancelled"] as const;
const IMPORT_STAGE_TYPES = [
	"downloadImage",
	"import_upload",
	"import_register",
	"processMedia",
	"auto_tagging",
	"extract_embedding_vector",
	"extract_ccip_vector",
] as const;

function importWorkQuery(batchIds: string[]) {
	const work = alias(jobs, "import_work");
	const settledWork = inArray(work.status, [...JOB_TERMINAL_STATUSES]);
	const stages = IMPORT_WORK_STAGES.flatMap((types, index) =>
		types.map((type) => sql`WHEN ${type} THEN ${index}::int`),
	);
	const stage = sql`CASE ${work.type} ${sql.join(stages, sql` `)} END`;
	// Give every target a fixed budget so scheduling new work can't take
	// credit away from finished stages. Settled targets fill unused slots.
	const targets = db
		.select({
			batchId: jobs.parentId,
			total: count(work.id).as("work_total"),
			settled: sql<number>`count(${work.id}) FILTER (WHERE ${settledWork})`.as(
				"work_settled",
			),
			units: sql<number>`CASE
				WHEN ${inArray(jobs.status, [...JOB_TERMINAL_STATUSES])} THEN ${IMPORT_TARGET_PROGRESS_UNITS}::int
				ELSE count(DISTINCT ${stage}) FILTER (WHERE ${settledWork})
			END`.as("progress_units"),
		})
		.from(jobs)
		.leftJoin(
			work,
			and(
				eq(work.parentId, jobs.id),
				inArray(work.type, IMPORT_WORK_STAGES.flat()),
			),
		)
		.where(
			and(
				eq(jobs.type, "import_batch_target"),
				inArray(jobs.parentId, batchIds),
			),
		)
		.groupBy(jobs.id, jobs.parentId, jobs.status)
		.as("import_targets");
	return db
		.select({
			batchId: targets.batchId,
			total: sql<number>`sum(${targets.total})::int`.as("total"),
			settled: sql<number>`sum(${targets.settled})::int`.as("settled"),
			completionRatio:
				sql<number>`sum(${targets.units})::float8 / (count(*) * ${IMPORT_TARGET_PROGRESS_UNITS}::int)`.as(
					"completion_ratio",
				),
		})
		.from(targets)
		.groupBy(targets.batchId);
}

// A child can finish between the cheap status check and the aggregate.
// Read the counters and work from the same statement snapshot.
export async function readImportProgress(id: string) {
	const work = importWorkQuery([id]).as("batch_work");
	const [row] = await db
		.select({
			payload: jobs.payload,
			total: work.total,
			settled: work.settled,
			completionRatio: work.completionRatio,
		})
		.from(jobs)
		.leftJoin(work, eq(work.batchId, jobs.id))
		.where(
			and(
				eq(jobs.id, id),
				eq(jobs.type, "import_batch_parent"),
				inArray(jobs.status, ["pending", "in_progress"]),
			),
		);
	if (!row) return;
	const { total, settled, completionRatio } = row;
	const payload: unknown =
		typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
	return {
		payload,
		importWork:
			total === null || settled === null || completionRatio === null
				? undefined
				: { total, settled, completionRatio },
	};
}

/** Read the active batches' persisted work in one query, independently of target pagination. */
export async function listImportWorkProgress(batchIds: string[]) {
	if (batchIds.length === 0) return new Map<string, ImportWorkProgress>();
	const rows = await importWorkQuery(batchIds);
	const progress = new Map<string, ImportWorkProgress>();
	for (const { batchId, ...counts } of rows) {
		if (batchId) progress.set(batchId, counts);
	}
	return progress;
}

async function listImportStages(id: string) {
	const target = alias(jobs, "import_target");
	const batch = alias(jobs, "import_batch");
	const types = [...IMPORT_STAGE_TYPES];
	// Follow parent IDs so legacy work with string-encoded payloads is counted too.
	const stages = await db
		.select({
			type: jobs.type,
			total: count(),
			processed: sql<number>`count(*) FILTER (WHERE ${jobs.status} = 'completed')::int`,
			failed: sql<number>`count(*) FILTER (WHERE ${jobs.status} = 'failed')::int`,
			cancelled: sql<number>`count(*) FILTER (WHERE ${jobs.status} = 'cancelled')::int`,
			pending: sql<number>`count(*) FILTER (WHERE ${jobs.status} = 'pending')::int`,
			running: sql<number>`count(*) FILTER (WHERE ${jobs.status} = 'in_progress')::int`,
		})
		.from(jobs)
		.innerJoin(
			target,
			and(eq(jobs.parentId, target.id), eq(target.type, "import_batch_target")),
		)
		.innerJoin(
			batch,
			and(eq(target.parentId, batch.id), eq(batch.type, "import_batch_parent")),
		)
		.where(and(eq(batch.id, id), inArray(jobs.type, types)))
		.groupBy(jobs.type);
	return types.flatMap((type) => stages.filter((stage) => stage.type === type));
}

// Historical jobs can store a JSON string in a JSONB column.
function decoded(value: SQL) {
	return sql`(CASE WHEN jsonb_typeof(${value})='string' AND pg_input_is_valid(${value}#>>'{}','jsonb') THEN (${value}#>>'{}')::jsonb ELSE ${value} END)`;
}

/** Expose fixed targets and their current stage, or read-only historical work. */
export async function listBatchTargets(input: {
	id: string;
	offset: number;
	limit: number;
}) {
	const [parent] = await db
		.select({
			type: jobs.type,
			status: jobs.status,
			payload: decoded(sql`${jobs.payload}`),
		})
		.from(jobs)
		.where(eq(jobs.id, input.id));
	const legacy =
		parent && legacyBatchTargetType(parent.type, parent.status, parent.payload);
	const payload = decoded(sql`${jobs.payload}`);
	const work = decoded(sql`coalesce(${jobs.payload},${jobs.result})`);
	const mediaId = legacy ? sql`ids.media_id` : sql`${payload}->>'mediaId'`;
	const query = db
		.select({
			childId: jobs.id,
			mediaId: sql<
				string | null
			>`case when pg_input_is_valid(${mediaId},'uuid') then (${mediaId})::uuid end`.as(
				"target_id",
			),
			label: (legacy
				? sql<string | null>`null::text`
				: sql<string | null>`${payload}->>'label'`
			).as("target_label"),
			skipped: sql<boolean>`coalesce(${payload}->>'skipped','false')='true'`.as(
				"skipped",
			),
			// A failed chunk has no per-image failure information.
			status: (legacy
				? sql<JobStatus | null>`case when ${jobs.status}='failed' and jsonb_typeof(${work}->'mediaIds')='array' then null else ${jobs.status} end`
				: sql<JobStatus | null>`${jobs.status}`
			).as("target_status"),
		})
		.from(jobs);
	const expanded = (
		legacy
			? query.innerJoin(
					sql`lateral jsonb_array_elements_text(case when jsonb_typeof(${work}->'mediaIds')='array' then ${work}->'mediaIds' else jsonb_build_array(${work}->>'mediaId') end) ids(media_id)`,
					sql`pg_input_is_valid(ids.media_id,'uuid')`,
				)
			: query
	)
		.where(
			and(
				eq(jobs.parentId, input.id),
				eq(jobs.type, legacy ?? "import_batch_target"),
			),
		)
		.as("target");
	// Paginate before looking up current work and media details.
	const page = db
		.select()
		.from(expanded)
		.orderBy(asc(expanded.childId), asc(expanded.mediaId))
		.limit(input.limit)
		.offset(input.offset)
		.as("page");
	const ranks = importAiStages.flatMap((types, rank) =>
		types.map((type) => sql`WHEN ${type} THEN ${rank + 1}::int`),
	);
	const [items, counts, stages] = await Promise.all([
		db
			.select({
				mediaId: page.mediaId,
				mediaSourceId: medias.mediaSourceId,
				mediaModifiedAt: medias.modifiedAt,
				label: sql<string>`coalesce(${medias.fileName},${page.label},${page.mediaId}::text,'')`,
				status: sql<JobStatus | null>`coalesce(step.status,${page.status})`,
				skipped: page.skipped,
				uploadReservationId: sql<
					string | null
				>`CASE WHEN step.type='import_upload' AND ((step.status='failed' AND EXISTS (SELECT 1 FROM active_runs root WHERE root.id=${input.id}::uuid AND root.status IN ('failed','cancelled'))) OR (step.status='pending' AND step.payload->>'awaitingFile'='true')) THEN step.id END`,
				stage: sql<string | null>`step.type`,
			})
			.from(page)
			.leftJoin(medias, sql`${medias.id}=${page.mediaId}`)
			.leftJoin(
				sql`LATERAL (
			SELECT w.id,w.type,w.status,w.payload FROM active_runs w WHERE w.parent_id=${page.childId}
			AND (w.status IN ('pending','in_progress') OR (w.status='failed' AND ${page.status}='failed'))
			ORDER BY (w.status='in_progress') DESC, CASE w.type ${sql.join(ranks, sql` `)} ELSE 0 END,w.created_at,w.id LIMIT 1
		) step`,
				legacy ? sql`false` : sql`true`,
			)
			.orderBy(asc(page.childId), asc(page.mediaId)),
		db.select({ total: sql<number>`count(*)::int` }).from(expanded),
		legacy ? [] : listImportStages(input.id),
	]);
	return batchTargetsSchema.assert({
		items,
		total: counts[0]?.total ?? 0,
		...(stages.length > 0 && { stages }),
	});
}
