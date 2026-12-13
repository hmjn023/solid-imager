CREATE TABLE "legacy_run_archive" (
	"family" text,
	"epoch" integer,
	"id" uuid,
	"original" jsonb NOT NULL,
	CONSTRAINT "legacy_run_archive_pkey" PRIMARY KEY("family","epoch","id")
);
--> statement-breakpoint
CREATE TABLE "run_authorities" (
	"family" text PRIMARY KEY,
	"epoch" integer DEFAULT 0 NOT NULL,
	"authority" text DEFAULT 'legacy' NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "valid_run_authority" CHECK ("authority" in ('legacy','moving','dedicated') and "epoch">=0)
);
--> statement-breakpoint
ALTER TABLE "import_requests" ADD COLUMN "request_key" text;--> statement-breakpoint
ALTER TABLE "import_requests" ADD COLUMN "canonical_id" uuid;--> statement-breakpoint
ALTER TABLE "import_requests" ADD COLUMN "blocked_reason" text;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pending_import_key" ON "import_requests" ("request_key") WHERE "status"='pending';--> statement-breakpoint
ALTER TABLE "import_requests" ADD CONSTRAINT "valid_import_state" CHECK ("status" in ('pending','in_progress','completed','failed','cancelled','blocked','alias') and ("status"='alias')=("canonical_id" is not null) and ("status"='blocked')=("blocked_reason" is not null));
--> statement-breakpoint
INSERT INTO run_authorities(family) VALUES ('imports');
--> statement-breakpoint
-- Existing AFTER triggers are also the fence for clients compiled before cutover.
-- FOR SHARE makes a pre-cutover repeatable-read transaction abort on an epoch change.
CREATE OR REPLACE FUNCTION public.mirror_import_request() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE owner text;
BEGIN
  SELECT authority INTO STRICT owner FROM public.run_authorities WHERE family='imports' FOR SHARE;
  IF owner='dedicated' THEN RAISE EXCEPTION 'legacy import writer disabled'; END IF;
  IF owner='moving' THEN RETURN NULL; END IF;
  IF TG_OP='DELETE' THEN
    DELETE FROM public.import_requests WHERE id=OLD.id;
    RETURN NULL;
  END IF;
  IF TG_OP='UPDATE' AND OLD.type='import_request' AND (NEW.type<>'import_request' OR NEW.id<>OLD.id) THEN
    DELETE FROM public.import_requests WHERE id=OLD.id;
  END IF;
  IF NEW.type='import_request' THEN
    INSERT INTO public.import_requests(id,target_source_id,status,input,result,created_at,updated_at)
    VALUES(NEW.id,NEW.source_id,NEW.status::text,NEW.payload,NEW.result,NEW.created_at,NEW.updated_at)
    ON CONFLICT(id) DO UPDATE SET target_source_id=EXCLUDED.target_source_id,status=EXCLUDED.status,
    input=EXCLUDED.input,result=EXCLUDED.result,created_at=EXCLUDED.created_at,updated_at=EXCLUDED.updated_at;
  END IF;
  RETURN NULL;
END $$;
