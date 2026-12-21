-- Support ordered per-type claims and pending type probes on either side of the storage cutover.
CREATE INDEX idx_jobs_worker_priority ON jobs (type, (parent_id IS NULL) DESC, created_at, id)
WHERE status = 'pending' AND type <> 'import_request' AND type <> 'import_batch_target';
--> statement-breakpoint
CREATE INDEX idx_flow_worker_priority ON flow_runs (type, (parent_id IS NULL) DESC, created_at, id)
WHERE status = 'pending' AND type <> 'import_request' AND type <> 'import_batch_target';
