-- active_runs can point at either store during cutover. Keep the predicate in sync with pendingWorkerJobs.
CREATE INDEX idx_jobs_worker_ready ON jobs (created_at, id)
WHERE status = 'pending' AND type <> 'import_request' AND type <> 'import_batch_target'
AND (type NOT IN ('import_register','import_upload') OR
     (payload->>'retrySubmission' IS NOT DISTINCT FROM 'true' AND payload->>'awaitingFile' IS DISTINCT FROM 'true'));
--> statement-breakpoint
CREATE INDEX idx_jobs_worker_busy ON jobs (type)
WHERE status = 'in_progress' AND claim_token IS NOT NULL;
--> statement-breakpoint
CREATE INDEX idx_flow_worker_ready ON flow_runs (created_at, id)
WHERE status = 'pending' AND type <> 'import_request' AND type <> 'import_batch_target'
AND (type NOT IN ('import_register','import_upload') OR
     (payload->>'retrySubmission' IS NOT DISTINCT FROM 'true' AND payload->>'awaitingFile' IS DISTINCT FROM 'true'));
--> statement-breakpoint
CREATE INDEX idx_flow_worker_busy ON flow_runs (type)
WHERE status = 'in_progress' AND claim_token IS NOT NULL;
