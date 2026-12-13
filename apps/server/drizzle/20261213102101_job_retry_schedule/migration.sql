ALTER TABLE "jobs" ADD COLUMN "available_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "retry_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_jobs_delayed" ON "jobs" ("available_at") WHERE "status" = 'pending' AND "available_at" IS NOT NULL;