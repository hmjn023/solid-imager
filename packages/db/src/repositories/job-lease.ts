import type { DrizzleExecutor } from "../types";
import { sql } from "drizzle-orm";
import { activeRuns as jobs } from "../run-storage";

// Historical jobs timestamps are UTC without a zone. Lease deadlines are timestamptz.
export const jobClock = sql`clock_timestamp() AT TIME ZONE 'UTC'`;
export const leaseDeadline = sql`clock_timestamp() + interval '1 hour'`;
export const newLease = {
	claimToken: sql`gen_random_uuid()`,
	leaseExpiresAt: leaseDeadline,
};
export const releaseLease = { claimToken: null, leaseExpiresAt: null };

// Neither a failed attempt nor a different worker may release the claim until
// recovery can restore the checkpoint under the original token.
export const publicationSettled = sql`NOT EXISTS (
	SELECT 1 FROM media_publications p
	WHERE NOT p.committed AND p.intent->>'workId' = active_runs.id::text
	  AND p.intent->>'claimToken' = active_runs.claim_token::text
)`;

/** Test the clock after acquiring the row lock. A statement can wait past
 * the deadline even when the blocking transaction never changed the row. */
export function activeClaim(token: string | null | undefined) {
	if (!token) return sql`false`;
	return sql`EXISTS (
		WITH locked AS MATERIALIZED (
			SELECT lease_expires_at FROM active_runs AS owner
			WHERE owner.id = ${jobs.id} AND owner.status = 'in_progress'
			  AND owner.claim_token::text = ${token} FOR UPDATE
		)
		SELECT 1 FROM locked WHERE lease_expires_at > clock_timestamp()
	)`;
}

/** Only emitted for a failed write inside the transaction, never an uncertain commit. */
export class JobOutputError extends Error {
	constructor(cause: unknown) {
		super("Job output failed", { cause });
	}
}

function isJobTransaction(value: unknown): value is DrizzleExecutor {
	return (
		typeof value === "object" &&
		value !== null &&
		"select" in value &&
		"insert" in value &&
		"update" in value &&
		"rollback" in value
	);
}

/** Fail closed instead of accidentally falling back to a non-transactional database. */
export function requireJobTransaction(value: unknown) {
	if (!isJobTransaction(value))
		throw new Error("Job output requires a transaction");
	return value;
}
