-- The old binary only knows public.jobs. New binaries use a single updatable
-- view, preserving FOR UPDATE SKIP LOCKED and writes in the output transaction.
INSERT INTO run_authorities(family) VALUES ('runtime');
--> statement-breakpoint
CREATE UNIQUE INDEX uq_jobs_identity ON jobs(id,type);
--> statement-breakpoint
CREATE VIEW active_runs AS SELECT * FROM jobs;
--> statement-breakpoint
CREATE TABLE run_identities(id uuid PRIMARY KEY);
--> statement-breakpoint
CREATE TABLE flow_runs (
 LIKE jobs INCLUDING DEFAULTS,
 PRIMARY KEY (id,type),
 FOREIGN KEY (source_id) REFERENCES media_sources(id) ON DELETE CASCADE,
 FOREIGN KEY (parent_id) REFERENCES run_identities(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
) PARTITION BY LIST (type);
--> statement-breakpoint
CREATE TABLE download_runs PARTITION OF flow_runs FOR VALUES IN ('downloadImage');
--> statement-breakpoint
CREATE TABLE batch_runs PARTITION OF flow_runs FOR VALUES IN
 ('import_batch_parent','batch_embedding_parent','batch_ccip_parent','bulk_tagging_parent','thumbnail_generation_parent');
--> statement-breakpoint
CREATE TABLE batch_items PARTITION OF flow_runs FOR VALUES IN ('import_batch_target');
--> statement-breakpoint
CREATE TABLE batch_dispatch_runs PARTITION OF flow_runs FOR VALUES IN
 ('extract_embedding_batch','batch_ccip_dispatch','bulk_tagging_dispatch');
--> statement-breakpoint
CREATE TABLE media_runs PARTITION OF flow_runs FOR VALUES IN
 ('processMedia','auto_tagging','extract_ccip_vector','extract_embedding_vector','generate_thumbnail');
--> statement-breakpoint
CREATE TABLE submission_runs PARTITION OF flow_runs FOR VALUES IN ('import_upload','import_register');
--> statement-breakpoint
CREATE TABLE source_transfer_runs PARTITION OF flow_runs FOR VALUES IN ('source_export','source_restore');
--> statement-breakpoint
CREATE TABLE maintenance_runs PARTITION OF flow_runs FOR VALUES IN ('tag_dictionary_refresh','character_clustering');
--> statement-breakpoint
-- Preserve admission and claim indexes. Two partial unique keys omit type
-- and are therefore local to the only partition that can satisfy the predicate.
DO $$
DECLARE idx record;
BEGIN
 FOR idx IN SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='jobs'
 AND indexname LIKE ANY(ARRAY['idx_jobs_%','uq_jobs_%'])
 AND indexname NOT IN ('uq_jobs_identity','idx_jobs_pending_import_request') LOOP
 EXECUTE replace(replace(idx.indexdef,idx.indexname,replace(idx.indexname,'_jobs_','_flow_')),
 ' ON public.jobs ', CASE WHEN idx.indexname IN ('uq_jobs_batch_tagging_item','uq_jobs_active_thumbnail')
 THEN ' ON public.media_runs ' ELSE ' ON public.flow_runs ' END);
 END LOOP;
END $$;
--> statement-breakpoint
-- Global IDs across partitions also support cascading deletes across families.
CREATE FUNCTION public.flow_identity() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='INSERT' THEN INSERT INTO run_identities VALUES (NEW.id);
 ELSIF TG_OP='DELETE' THEN DELETE FROM run_identities WHERE id=OLD.id;
 END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER flow_identity AFTER INSERT OR DELETE ON flow_runs FOR EACH ROW EXECUTE FUNCTION public.flow_identity();
--> statement-breakpoint
CREATE FUNCTION public.fence_flow_write() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE' AND (OLD.id,OLD.type) IS DISTINCT FROM (NEW.id,NEW.type) THEN RAISE EXCEPTION 'immutable run identity'; END IF;
 IF pg_trigger_depth()=1 AND (SELECT authority FROM run_authorities WHERE family='runtime' FOR SHARE) IS DISTINCT FROM 'dedicated'
 AND (SELECT authority FROM run_authorities WHERE family='runtime') IS DISTINCT FROM 'moving'
 THEN RAISE EXCEPTION 'shadow is not writable'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fence_flow_write BEFORE INSERT OR UPDATE OR DELETE ON flow_runs FOR EACH ROW EXECUTE FUNCTION public.fence_flow_write();
--> statement-breakpoint
CREATE FUNCTION public.mirror_runtime() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE state run_authorities%ROWTYPE;
BEGIN
 SELECT * INTO STRICT state FROM run_authorities WHERE family='runtime' FOR SHARE;
 IF state.authority='dedicated' THEN RAISE EXCEPTION 'legacy jobs disabled'; END IF;
 IF state.authority='moving' OR state.epoch=0 THEN RETURN NULL; END IF;
 IF TG_OP='UPDATE' AND (OLD.id,OLD.type) IS DISTINCT FROM (NEW.id,NEW.type) THEN RAISE EXCEPTION 'immutable run identity'; END IF;
 IF TG_OP='DELETE' THEN
   DELETE FROM flow_runs WHERE id=OLD.id AND type=OLD.type;
 ELSIF NEW.type <> 'import_request' THEN
   INSERT INTO flow_runs SELECT NEW.* ON CONFLICT(id,type) DO UPDATE SET
    source_id=NEW.source_id,status=NEW.status,payload=NEW.payload,result=NEW.result,error=NEW.error,
    created_at=NEW.created_at,updated_at=NEW.updated_at,parent_id=NEW.parent_id,
    cancel_requested_at=NEW.cancel_requested_at,cancelled_at=NEW.cancelled_at,attempt_count=NEW.attempt_count,
    claim_token=NEW.claim_token,lease_expires_at=NEW.lease_expires_at,available_at=NEW.available_at,retry_count=NEW.retry_count,
    started_at=NEW.started_at,finished_at=NEW.finished_at,artifact_path=NEW.artifact_path,
    artifact_file_name=NEW.artifact_file_name,artifact_content_type=NEW.artifact_content_type,
    artifact_size=NEW.artifact_size,artifact_expires_at=NEW.artifact_expires_at;
 END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER mirror_runtime AFTER INSERT OR UPDATE OR DELETE ON jobs FOR EACH ROW EXECUTE FUNCTION public.mirror_runtime();
