import { sql } from "drizzle-orm";
import { jobs } from "../schema";

// Historical jobs timestamps are UTC without a zone. Lease deadlines are timestamptz.
export const jobClock = sql`clock_timestamp() AT TIME ZONE 'UTC'`;
export const leaseDeadline = sql`clock_timestamp() + interval '1 hour'`;
export const newLease = {
	claimToken: sql`gen_random_uuid()`,
	leaseExpiresAt: leaseDeadline,
};
export const releaseLease = { claimToken: null, leaseExpiresAt: null };

/** Test the clock after acquiring the row lock. A statement can wait past
 * the deadline even when the blocking transaction never changed the row. */
export function activeClaim(token: string | null | undefined) {
	if (!token) return sql`false`;
	return sql`EXISTS (
		WITH locked AS MATERIALIZED (
			SELECT lease_expires_at FROM jobs AS owner
			WHERE owner.id = ${jobs.id} AND owner.status = 'in_progress'
			  AND owner.claim_token::text = ${token} FOR UPDATE
		)
		SELECT 1 FROM locked WHERE lease_expires_at > clock_timestamp()
	)`;
}
