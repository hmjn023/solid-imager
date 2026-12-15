-- Experimental profile experiment-1. Payload only, before storage/index overhead.
WITH per_image AS (
 SELECT m.source_id, m.id, count(r.id) AS crops,
        count(*) FILTER (WHERE r.kind = 'manual') AS manual,
        count(*) FILTER (WHERE r.kind = 'person' AND r.score >= 0.7::real
                         AND r.width * r.height >= 0.04::real) AS detected
 FROM media m
 LEFT JOIN media_regions r ON r.media_id = m.id AND r.kind <> 'full'
   AND r.state = 'registered' AND r.source_modified_at = m.modified_at
 WHERE m.media_type = 'image'
 GROUP BY m.source_id, m.id
), distribution AS (
 SELECT source_id, crops,
        CASE WHEN manual + detected > 1 THEN manual + detected ELSE manual END AS selected
 FROM per_image
)
SELECT source_id, crops, selected, count(*) AS images,
       count(*) * crops AS all_vectors, count(*) * selected AS selected_vectors,
       count(*) * selected * 768 * 4 AS selected_payload_bytes
FROM distribution
GROUP BY source_id, crops, selected
ORDER BY source_id, crops, selected
