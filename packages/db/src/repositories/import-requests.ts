import { eq, sql } from "drizzle-orm";
import { legacyJobs as jobs } from "../legacy-jobs";
import { importRequests } from "../schema";
import type { DrizzleExecutor } from "../types";

// Use one statement snapshot. Never return raw input, URLs or session credentials.
export async function auditImportRequests(db: DrizzleExecutor) {
	const legacy = db
		.select({
			id: jobs.id,
			source: jobs.mediaSourceId,
			status: jobs.status,
			input: jobs.payload,
			result: jobs.result,
			created: jobs.createdAt,
			updated: jobs.updatedAt,
		})
		.from(jobs)
		.where(eq(jobs.type, "import_request"))
		.as("legacy");
	const shadow = importRequests;
	const [counts] = await db
		.select({
			missing:
				sql<number>`count(*) filter (where ${shadow.id} is null)`.mapWith(
					Number,
				),
			extra: sql<number>`count(*) filter (where ${legacy.id} is null)`.mapWith(
				Number,
			),
			changed:
				sql<number>`count(*) filter (where ${legacy.id} is not null and ${shadow.id} is not null and
 row(${legacy.source},${legacy.status}::text,${legacy.input},${legacy.result},${legacy.created},${legacy.updated})
 is distinct from row(${shadow.targetSourceId},${shadow.status},${shadow.input},${shadow.result},${shadow.createdAt},${shadow.updatedAt}))`.mapWith(
					Number,
				),
		})
		.from(legacy)
		.fullJoin(shadow, eq(legacy.id, shadow.id));
	return counts;
}
