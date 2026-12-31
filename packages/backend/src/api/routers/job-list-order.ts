import { inferenceStages as stages } from "@solid-imager/core/jobs";
import { asc, inArray, sql } from "drizzle-orm";
import { listedJobs as jobs } from "./job-history";

// These pools run concurrently. Do not imply download → thumbnail → metadata serial execution.
const PARALLEL_JOB_TYPES = [
	"downloadImage",
	"generate_thumbnail",
	"processMedia",
	"import_upload",
	"import_register",
	"import_batch_parent",
	"thumbnail_generation_parent",
	"source_export",
	"source_restore",
	"character_clustering",
];

/** A stable approximation of processing order, applied before pagination. */
export function jobListOrder() {
	const active = inArray(jobs.status, ["in_progress", "pending"]);
	const inferenceStages = stages.map(({ types, extra, parent }, index) => {
		const displayTypes: string[] = [...types, ...extra, parent];
		if (parent === "bulk_tagging_parent")
			displayTypes.push("region_detection_parent");
		return sql`WHEN ${inArray(jobs.type, displayTypes)} THEN ${index + 1}::int`;
	});
	const stage = sql`CASE
		WHEN ${inArray(jobs.type, PARALLEL_JOB_TYPES)} THEN 0
		${sql.join(inferenceStages, sql` `)}
		ELSE ${stages.length + 1}::int END`;

	return [
		sql`CASE ${jobs.status} WHEN 'in_progress' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END ASC`,
		sql`CASE WHEN ${active} THEN ${stage} ELSE 0 END ASC`,
		// The AI worker admits standalone jobs ahead of batch children within a stage.
		sql`CASE WHEN ${active} AND ${stage} BETWEEN 1 AND ${stages.length}::int
			THEN (${jobs.parentId} IS NOT NULL)::int ELSE 0 END ASC`,
		// Heartbeats and progress must not move active rows within their group.
		sql`CASE WHEN ${active} THEN ${jobs.createdAt} END ASC`,
		sql`CASE WHEN NOT (${active}) THEN coalesce(${jobs.finishedAt}, ${jobs.cancelledAt}, ${jobs.updatedAt}, ${jobs.createdAt}) END DESC`,
		asc(jobs.id),
	];
}
