import { sql } from "drizzle-orm";

/** Older job writers stored a JSON object as a string inside the JSONB column. */
export function normalizedPayloadExpression(column = sql`payload`) {
	return sql`COALESCE(
		CASE WHEN jsonb_typeof(${column}) = 'string' AND pg_input_is_valid(${column}#>>'{}', 'jsonb')
			THEN (${column}#>>'{}')::jsonb ELSE ${column} END,
		'{}'::jsonb
	)`;
}

// A saved standalone multi-image request must become a fixed batch before claim.
export function savedCcipChunk() {
	const payload = normalizedPayloadExpression(sql`active_runs.payload`);
	return sql`(active_runs.type='extract_ccip_vector' and active_runs.parent_id is null and ${payload} ? 'mediaIds')`;
}
