import { sql } from "drizzle-orm";

/** Bind serialized JSON as text. Bun.SQL would JSON-encode the string again
 * if PostgreSQL inferred the parameter type as jsonb. Pass the original value. */
export function bindJsonb(value: unknown) {
	const text = JSON.stringify(value);
	if (text === undefined) throw new TypeError("Expected a JSON value");
	return sql`${text}::text::jsonb`;
}
