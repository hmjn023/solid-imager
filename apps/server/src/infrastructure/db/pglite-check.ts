import type { PGlite } from "@electric-sql/pglite";

/** Check the catalogs before a migration can rewrite a truncated relation. */
export async function checkPgliteIndexes(client: PGlite) {
	const { rows } = await client.query<{ name: string }>(`
 SELECT i.indexrelid::regclass::text AS name
 FROM pg_index i JOIN pg_class t ON t.oid=i.indrelid
 WHERE t.relnamespace='public'::regnamespace AND t.relname IN ('jobs','media')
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
 SELECT 1 FROM pg_class WHERE oid=to_regclass('public.jobs') AND relpersistence='p'
 AND (SELECT count(*) FROM pg_attribute WHERE attrelid=to_regclass('public.jobs')
 AND NOT attisdropped AND attname IN ('claim_token','lease_expires_at','available_at','retry_count'))=4`);
	if (!rows.length)
		throw new Error(
			"PGlite schema is out of date. Stop the server, back up the data directory and run bun run --cwd apps/server db:migrate before restarting.",
		);

	const missing = await client.query<{ name: string }>(`
 SELECT required.name
 FROM (VALUES
 ('uq_jobs_active_media_work'), ('uq_jobs_active_vector'),
 ('uq_jobs_batch_tagging_item'), ('uq_jobs_active_thumbnail'),
 ('uq_jobs_active_tag_dictionary_refresh'), ('uq_jobs_import_media_step')
 ) AS required(name)
 WHERE NOT EXISTS (
 SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
 WHERE i.indrelid='public.jobs'::regclass AND c.relname=required.name
 AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive
 )`);
	if (missing.rows.length)
		throw new Error(
			"Missing or invalid unique indexes on jobs: " +
				missing.rows.map((row) => row.name).join(", ") +
				". Stop the server and check the migration history before restarting.",
		);
}
