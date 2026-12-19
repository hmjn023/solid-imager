CREATE TABLE "import_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"target_source_id" uuid,
	"status" text NOT NULL,
	"input" jsonb,
	"result" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_import_requests_pending" ON "import_requests" ("created_at","id") WHERE "status"='pending';
--> statement-breakpoint
-- jobs remains the only authority. Install these triggers before copying rows
-- so a concurrent legacy writer cannot commit between the snapshot and capture.
CREATE FUNCTION public.mirror_import_request() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.import_requests WHERE id = OLD.id;
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.type = 'import_request'
    AND (NEW.type <> 'import_request' OR NEW.id <> OLD.id) THEN
    DELETE FROM public.import_requests WHERE id = OLD.id;
  END IF;
  IF NEW.type = 'import_request' THEN
    INSERT INTO public.import_requests (id, target_source_id, status, input, result, created_at, updated_at)
    VALUES (NEW.id, NEW.source_id, NEW.status::text, NEW.payload, NEW.result, NEW.created_at, NEW.updated_at)
    ON CONFLICT (id) DO UPDATE SET
      target_source_id = EXCLUDED.target_source_id, status = EXCLUDED.status,
      input = EXCLUDED.input, result = EXCLUDED.result,
      created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER mirror_import_insert AFTER INSERT ON public.jobs
FOR EACH ROW WHEN (NEW.type = 'import_request') EXECUTE FUNCTION public.mirror_import_request();
--> statement-breakpoint
CREATE TRIGGER mirror_import_update AFTER UPDATE ON public.jobs
FOR EACH ROW WHEN (OLD.type = 'import_request' OR NEW.type = 'import_request') EXECUTE FUNCTION public.mirror_import_request();
--> statement-breakpoint
CREATE TRIGGER mirror_import_delete AFTER DELETE ON public.jobs
FOR EACH ROW WHEN (OLD.type = 'import_request') EXECUTE FUNCTION public.mirror_import_request();
--> statement-breakpoint
INSERT INTO public.import_requests (id, target_source_id, status, input, result, created_at, updated_at)
SELECT id, source_id, status::text, payload, result, created_at, updated_at
FROM public.jobs WHERE type = 'import_request'
ON CONFLICT (id) DO NOTHING;
