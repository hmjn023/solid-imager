import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	index,
	pgTable,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { runColumns } from "./schema";

// Physical pre-cutover table. Only migration tooling and rollback code use this relation.
export const legacyJobs = pgTable(
	"jobs",
	{
		...runColumns(),
		parentId: uuid("parent_id").references((): AnyPgColumn => legacyJobs.id, {
			onDelete: "cascade",
		}),
	},
	(table) => [
		index("idx_jobs_pending_import_request")
			.on(table.id)
			.where(
				sql`${table.status} = 'pending' AND ${table.type} = 'import_request'`,
			),
		index("idx_jobs_delayed")
			.on(table.availableAt)
			.where(
				sql`${table.status} = 'pending' AND ${table.availableAt} IS NOT NULL`,
			),
		index("idx_jobs_pending_created")
			.on(table.createdAt, table.id)
			.where(
				sql`${table.status} = 'pending' AND ${table.type} <> 'import_request'`,
			),
		index("idx_jobs_pending_type_created")
			.on(table.type, table.createdAt, table.id)
			.where(
				sql`${table.status} = 'pending' AND ${table.type} <> 'import_request'`,
			),
		uniqueIndex("uq_jobs_active_media_work").on(
			table.type,
			table.mediaSourceId,
			sql`(${table.payload}->>'mediaId')`,
			sql`(coalesce(${table.payload}->>'workRevision','legacy'))`,
			sql`(coalesce(${table.payload}->>'force','false'))`,
			sql`(coalesce(${table.payload}->>'skipMetadataExtraction','false'))`,
			sql`(md5(coalesce(${table.payload}->>'sourcePath','')))`,
		)
			.where(sql`${table.type} IN ('processMedia','auto_tagging') AND ${table.parentId} IS NULL
 AND ${table.mediaSourceId} IS NOT NULL AND ${table.status} IN ('pending','in_progress')
 AND ${table.payload}->>'mediaId' IS NOT NULL`),
		uniqueIndex("uq_jobs_batch_tagging_item")
			.on(table.parentId, sql`(${table.payload}->>'mediaId')`)
			.where(
				sql`${table.type}='auto_tagging' AND ${table.parentId} IS NOT NULL AND ${table.status} IN ('pending','in_progress')`,
			),
		uniqueIndex("uq_jobs_active_vector").on(
			table.type,
			table.mediaSourceId,
			sql`(${table.payload}->>'mediaId')`,
			sql`(COALESCE(${table.payload}->>'force','false'))`,
			sql`(COALESCE(${table.payload}->>'vectorRevision','legacy'))`,
		)
			.where(sql`${table.type} IN ('extract_ccip_vector','extract_embedding_vector')
				AND ${table.parentId} IS NULL AND ${table.mediaSourceId} IS NOT NULL
				AND ${table.status} IN ('pending','in_progress')
				AND ${table.payload}->>'mediaId' IS NOT NULL`),
		uniqueIndex("uq_jobs_active_thumbnail")
			.on(
				table.mediaSourceId,
				sql`(${table.payload}->>'mediaId')`,
				sql`(${table.payload}->>'size')`,
			)
			.where(
				sql`${table.type} = 'generate_thumbnail'
					AND ${table.status} IN ('pending', 'in_progress')
					AND ${table.mediaSourceId} IS NOT NULL`,
			),
		uniqueIndex("uq_jobs_active_tag_dictionary_refresh")
			.on(table.type)
			.where(
				sql`${table.type} = 'tag_dictionary_refresh' AND ${table.status} IN ('pending', 'in_progress')`,
			),
		index("idx_jobs_active_lease")
			.on(table.leaseExpiresAt)
			.where(
				sql`${table.status} = 'in_progress' AND ${table.leaseExpiresAt} IS NOT NULL`,
			),
		index("idx_jobs_cancelable")
			.on(table.status, table.updatedAt)
			.where(sql`${table.status} IN ('pending', 'in_progress')`),
		index("idx_jobs_artifact_expiry")
			.on(table.artifactExpiresAt)
			.where(sql`${table.artifactPath} IS NOT NULL`),
		index("idx_jobs_import_stage")
			.on(sql`(${table.payload}->>'importBatchId')`, table.type)
			.where(
				sql`${table.status} IN ('pending','in_progress') AND ${table.payload}->>'importBatchId' IS NOT NULL`,
			),
		uniqueIndex("uq_jobs_import_media_step")
			.on(table.parentId, table.type, sql`(${table.payload}->>'mediaId')`)
			.where(
				sql`${table.parentId} IS NOT NULL AND ${table.payload}->>'importBatchId' IS NOT NULL AND ${table.payload}->>'mediaId' IS NOT NULL`,
			),
		index("idx_jobs_parent_type")
			.on(table.parentId, table.type)
			.where(sql`${table.parentId} IS NOT NULL`),
	],
);
