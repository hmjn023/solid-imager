import { pgTable } from "drizzle-orm/pg-core";
import { runColumns } from "./schema";

// Updatable projection. The cutover transaction changes its backing relation.
// Keep this outside the schema scanned by drizzle-kit.
export const activeRuns = pgTable("active_runs", runColumns());
