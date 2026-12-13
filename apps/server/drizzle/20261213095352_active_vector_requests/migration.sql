CREATE UNIQUE INDEX "uq_jobs_active_vector" ON "jobs" ("type","source_id",("payload"->>'mediaId'),(COALESCE("payload"->>'force','false')),(COALESCE("payload"->>'vectorRevision','legacy'))) WHERE "type" IN ('extract_ccip_vector','extract_embedding_vector')
				AND "parent_id" IS NULL AND "source_id" IS NOT NULL
				AND "status" IN ('pending','in_progress')
				AND "payload"->>'mediaId' IS NOT NULL;