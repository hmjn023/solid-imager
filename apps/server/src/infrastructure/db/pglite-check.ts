import type { PGlite } from "@electric-sql/pglite";

/** Check the catalogs before a migration can rewrite a truncated relation. */
export async function checkPgliteIndexes(client: PGlite) {
	const { rows } = await client.query<{ name: string }>(`
 SELECT i.indexrelid::regclass::text AS name
 FROM pg_index i JOIN pg_class t ON t.oid=i.indrelid
 WHERE t.relnamespace='public'::regnamespace AND t.relkind='r' AND (t.relname IN ('jobs','retired_jobs','media','media_publications','media_processing_states','region_processing_states','import_requests','run_identities','source_sync_runs','source_sync_changes')
 OR EXISTS (SELECT 1 FROM pg_inherits WHERE inhparent=to_regclass('public.flow_runs') AND inhrelid=t.oid))
 AND i.indisvalid AND coalesce(pg_relation_size(i.indexrelid),0)=0`);
	if (rows.length)
		throw new Error(
			"PGlite has missing or empty indexes: " +
				rows.map((row) => row.name).join(", ") +
				". Stop all clients and preserve the data directory for recovery. Do not migrate in place.",
		);
}

export async function checkPgliteRuntime(client: PGlite) {
	await checkPgliteIndexes(client);
	const { rows } = await client.query(`
 SELECT 1 FROM pg_class WHERE oid=coalesce(to_regclass('public.jobs'),to_regclass('public.retired_jobs'))
 AND num_nonnulls(to_regclass('public.jobs'),to_regclass('public.retired_jobs'))=1
 AND relpersistence='p' AND relkind='r'
 AND (SELECT count(*) FROM pg_attribute WHERE attrelid IN (
  to_regclass('public.ccip_embeddings'),to_regclass('public.image_embeddings'),to_regclass('public.region_image_embeddings'))
 AND attname='searchable' AND attgenerated='s' AND NOT attisdropped)=3
 AND to_regclass('public.active_runs') IS NOT NULL
 AND to_regclass('public.flow_runs') IS NOT NULL
 AND (SELECT count(*) FROM pg_inherits WHERE inhparent=to_regclass('public.flow_runs')
 AND inhrelid IN (to_regclass('public.batch_runs'),to_regclass('public.batch_items'),to_regclass('public.batch_dispatch_runs')))=3
 AND to_regclass('public.region_runs') IS NOT NULL
 AND to_regclass('public.media_publications') IS NOT NULL
 AND to_regclass('public.region_processing_states') IS NOT NULL
 AND to_regclass('public.source_sync_changes') IS NOT NULL
 AND to_regclass('public.run_authorities') IS NOT NULL
 AND (SELECT count(*) FROM pg_attribute WHERE attrelid=pg_class.oid
 AND NOT attisdropped AND attname IN ('claim_token','lease_expires_at','available_at','retry_count'))=4`);
	if (!rows.length)
		throw new Error(
			"PGlite schema is out of date. Stop the server, back up the data directory and run bun run --cwd apps/server db:migrate before restarting.",
		);

	const authority = await client.query(`
 SELECT 1 WHERE to_regclass('public.retired_jobs') IS NULL OR (
  (SELECT count(*) FROM public.run_authorities WHERE family IN ('runtime','imports') AND authority='dedicated')=2
  AND (SELECT bool_and(d.refobjid='public.flow_runs'::regclass) FROM pg_rewrite r JOIN pg_depend d ON d.objid=r.oid
    WHERE r.ev_class='public.active_runs'::regclass AND d.classid='pg_rewrite'::regclass
    AND d.refclassid='pg_class'::regclass AND d.refobjid<>r.ev_class)
 )`);
	if (!authority.rows.length)
		throw new Error("Inconsistent retired jobs authority");
	const missing = await client.query<{ name: string }>(`
 SELECT required.name
 FROM (VALUES
 ('uq_jobs_active_media_work'), ('uq_jobs_active_vector'),
 ('uq_jobs_batch_tagging_item'), ('uq_jobs_active_thumbnail'),
 ('uq_jobs_active_tag_dictionary_refresh'), ('uq_jobs_import_media_step'), ('uq_jobs_identity'),
 ('uq_flow_active_media_work'), ('uq_flow_active_vector'), ('uq_flow_batch_tagging_item'),
 ('uq_flow_active_thumbnail'), ('uq_flow_active_tag_dictionary_refresh'), ('uq_flow_import_media_step')
 ) AS required(name)
 WHERE NOT EXISTS (
 SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
 WHERE i.indrelid=CASE WHEN required.name LIKE 'uq_jobs_%' THEN coalesce(to_regclass('public.jobs'),to_regclass('public.retired_jobs'))
 WHEN required.name IN ('uq_flow_active_thumbnail','uq_flow_batch_tagging_item') THEN 'public.media_runs'::regclass
 ELSE 'public.flow_runs'::regclass END AND c.relname=required.name
 AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive
 )`);
	if (missing.rows.length)
		throw new Error(
			"Missing or invalid unique indexes on jobs: " +
				missing.rows.map((row) => row.name).join(", ") +
				". Stop the server and check the migration history before restarting.",
		);
}
