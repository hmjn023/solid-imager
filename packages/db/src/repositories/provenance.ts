import {
	EXTERNAL_PROVENANCE_RANK,
	PROVENANCE_RANK,
} from "@solid-imager/core/shared";
import { type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

/** Build a SQL CASE expression returning the shared numeric provenance rank. */
export function provenanceRankSql(column: AnyPgColumn | SQL): SQL {
	const clauses = Object.entries(PROVENANCE_RANK).map(
		([source, rank]) => sql`WHEN ${source} THEN ${sql.raw(String(rank))}`,
	);
	return sql`(CASE ${column} ${sql.join(clauses, sql` `)} ELSE ${sql.raw(String(EXTERNAL_PROVENANCE_RANK))} END)`;
}

/** Allow ON CONFLICT DO UPDATE when incoming rank is greater than or equal to existing rank. */
export function provenanceOverwriteSql(existingSource: AnyPgColumn): SQL {
	return sql`${provenanceRankSql(sql`excluded.source`)} >= ${provenanceRankSql(existingSource)}`;
}
