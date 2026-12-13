-- Read-only. Run after pausing producers and workers, before the #619 migrations.
-- Return every conflicting ID. Never select a winner or change parent counters here.
WITH active AS (
 SELECT id, type, parent_id, source_id, payload, payload->>'mediaId' AS media_id
 FROM jobs WHERE status IN ('pending', 'in_progress')
), keyed AS (
 SELECT id, type, CASE
  WHEN parent_id IS NULL AND source_id IS NOT NULL AND type IN ('processMedia','auto_tagging')
   THEN jsonb_build_array(source_id, media_id, coalesce(payload->>'workRevision','legacy'),
     coalesce(payload->>'force','false'), coalesce(payload->>'skipMetadataExtraction','false'),
     md5(coalesce(payload->>'sourcePath','')))
  WHEN parent_id IS NULL AND source_id IS NOT NULL AND type IN ('extract_ccip_vector','extract_embedding_vector')
   THEN jsonb_build_array(source_id, media_id, coalesce(payload->>'force','false'),
     coalesce(payload->>'vectorRevision','legacy'))
  WHEN parent_id IS NOT NULL AND type='auto_tagging'
   THEN jsonb_build_array(parent_id, media_id)
 END AS work_key
 FROM active WHERE media_id IS NOT NULL
)
SELECT type, work_key, count(*) AS copies, array_agg(id ORDER BY id) AS job_ids
FROM keyed WHERE work_key IS NOT NULL
GROUP BY type, work_key HAVING count(*) > 1 ORDER BY type, work_key;
