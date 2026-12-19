CREATE TABLE "media_processing_states" (
	"media_id" uuid,
	"task_kind" text,
	"input" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_revision" text NOT NULL,
	"completed_revision" text,
	"claim_token" uuid,
	"claimed_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"lease_expires_at" timestamp with time zone,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now(),
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_processing_states_pkey" PRIMARY KEY("media_id","task_kind"),
	CONSTRAINT "media_processing_task" CHECK ("task_kind" in ('metadata','thumbnail','tagging','ccip') AND ("input"->'task'->>'kind') IS NOT DISTINCT FROM "task_kind" AND ("input"->>'mediaId') IS NOT DISTINCT FROM "media_id"::text),
	CONSTRAINT "media_processing_status" CHECK ("status" in ('pending','in_progress','ready','failed') AND "attempt_count">=0 AND length("requested_revision")>0 AND (("status"='pending')=("available_at" IS NOT NULL)) AND ("status"<>'ready' OR "completed_revision" IS NOT DISTINCT FROM "requested_revision") AND ("status"<>'failed' OR "last_error" IS NOT NULL)),
	CONSTRAINT "media_processing_claim" CHECK (CASE WHEN "status"='in_progress' THEN "attempt_count">0 AND "claim_token" IS NOT NULL AND "claimed_at" IS NOT NULL AND "heartbeat_at" IS NOT NULL AND "lease_expires_at" IS NOT NULL ELSE "claim_token" IS NULL AND "claimed_at" IS NULL AND "heartbeat_at" IS NULL AND "lease_expires_at" IS NULL END)
);
--> statement-breakpoint
CREATE INDEX "idx_media_processing_due" ON "media_processing_states" ("available_at","media_id","task_kind") WHERE "status"='pending';--> statement-breakpoint
CREATE INDEX "idx_media_processing_stale" ON "media_processing_states" ("lease_expires_at") WHERE "status"='in_progress';--> statement-breakpoint
ALTER TABLE "media_processing_states" ADD CONSTRAINT "media_processing_states_media_id_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE CASCADE;