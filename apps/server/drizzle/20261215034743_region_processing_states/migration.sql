CREATE TABLE "region_processing_states" (
	"region_id" uuid,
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
	CONSTRAINT "region_processing_states_pkey" PRIMARY KEY("region_id","task_kind"),
	CONSTRAINT "region_processing_task" CHECK ("task_kind" in ('ccip','gemma2') AND ("input"->>'kind') IS NOT DISTINCT FROM "task_kind" AND ("input"->>'regionId') IS NOT DISTINCT FROM "region_id"::text),
	CONSTRAINT "region_processing_status" CHECK ("status" in ('pending','in_progress','ready','failed','unverified') AND "attempt_count">=0 AND length("requested_revision")>0 AND (("status"='pending')=("available_at" IS NOT NULL)) AND ("status"<>'ready' OR "completed_revision" IS NOT DISTINCT FROM "requested_revision") AND ("status"<>'failed' OR "last_error" IS NOT NULL)),
	CONSTRAINT "region_processing_claim" CHECK (CASE WHEN "status"='in_progress' THEN "attempt_count">0 AND "claim_token" IS NOT NULL AND "claimed_at" IS NOT NULL AND "heartbeat_at" IS NOT NULL AND "lease_expires_at" IS NOT NULL ELSE "claim_token" IS NULL AND "claimed_at" IS NULL AND "heartbeat_at" IS NULL AND "lease_expires_at" IS NULL END)
);
--> statement-breakpoint
CREATE INDEX "idx_region_processing_updated" ON "region_processing_states" ("updated_at","region_id","task_kind");--> statement-breakpoint
CREATE INDEX "idx_region_processing_due" ON "region_processing_states" ("available_at","region_id","task_kind") WHERE "status"='pending';--> statement-breakpoint
CREATE INDEX "idx_region_processing_stale" ON "region_processing_states" ("lease_expires_at") WHERE "status"='in_progress';--> statement-breakpoint
ALTER TABLE "region_processing_states" ADD CONSTRAINT "region_processing_states_region_id_media_regions_id_fkey" FOREIGN KEY ("region_id") REFERENCES "media_regions"("id") ON DELETE CASCADE;
--> statement-breakpoint
-- Historical vectors have no verifiable input snapshot. Do not trigger inference on upgrade.
INSERT INTO region_processing_states(region_id,task_kind,input,status,requested_revision,available_at)
SELECT r.id,v.kind,jsonb_build_object('regionId',r.id,'kind',v.kind),'unverified',
 encode(sha256(convert_to(r.id::text || '/' || v.kind,'UTF8')),'hex'),NULL
FROM media_regions r JOIN (
 SELECT region_id,'ccip' AS kind FROM ccip_embeddings
 UNION SELECT region_id,'gemma2' FROM region_image_embeddings
) v ON r.id=v.region_id WHERE r.kind <> 'full';
