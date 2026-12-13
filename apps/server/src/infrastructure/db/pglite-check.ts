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
 AND to_regclass('public.uq_jobs_active_media_work') IS NOT NULL
 AND (SELECT count(*) FROM pg_attribute WHERE attrelid=to_regclass('public.jobs')
 AND NOT attisdropped AND attname IN ('claim_token','lease_expires_at','available_at','retry_count'))=4`);
	if (!rows.length)
		throw new Error(
			"PGlite schema is out of date. Stop the server, back up the data directory and run bun run --cwd apps/server db:migrate before restarting.",
		);
}
