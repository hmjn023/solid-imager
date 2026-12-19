ALTER TABLE "jobs" ADD COLUMN "claim_token" uuid;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "lease_expires_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "idx_jobs_active_lease" ON "jobs" ("lease_expires_at") WHERE "status" = 'in_progress' AND "lease_expires_at" IS NOT NULL;