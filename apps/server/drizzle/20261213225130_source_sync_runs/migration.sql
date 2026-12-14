CREATE TABLE "source_sync_changes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"source_id" uuid NOT NULL,
	"file_path" text NOT NULL,
	"revision" bigint NOT NULL,
	"operation" text NOT NULL,
	CONSTRAINT "source_operation" CHECK ("operation" in ('upsert','delete'))
);
--> statement-breakpoint
CREATE TABLE "source_sync_runs" (
	"source_id" uuid PRIMARY KEY,
	"generation" bigint DEFAULT 0 NOT NULL,
	"target" bigint DEFAULT 0 NOT NULL,
	"completed" bigint DEFAULT 0 NOT NULL,
	"claim_token" uuid,
	"lease_expires_at" timestamp with time zone,
	CONSTRAINT "sync_watermarks" CHECK ("completed"<="target" and "target"<="generation" and ("claim_token" is null)=("lease_expires_at" is null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "source_dirty_path" ON "source_sync_changes" ("source_id","file_path");--> statement-breakpoint
ALTER TABLE "source_sync_changes" ADD CONSTRAINT "source_sync_changes_source_id_source_sync_runs_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "source_sync_runs"("source_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "source_sync_runs" ADD CONSTRAINT "source_sync_runs_source_id_media_sources_id_fkey" FOREIGN KEY ("source_id") REFERENCES "media_sources"("id") ON DELETE CASCADE;
--> statement-breakpoint
-- Directory scans and transfer claims serialize on this row. Lock producers
-- while installing the trigger so existing and concurrently added sources agree.
CREATE FUNCTION public.init_source_sync() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 INSERT INTO source_sync_runs(source_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER init_source_sync AFTER INSERT ON media_sources FOR EACH ROW EXECUTE FUNCTION public.init_source_sync();
--> statement-breakpoint
INSERT INTO source_sync_runs(source_id) SELECT id FROM media_sources ON CONFLICT DO NOTHING;
