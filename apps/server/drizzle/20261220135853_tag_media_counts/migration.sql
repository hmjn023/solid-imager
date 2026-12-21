CREATE TABLE "tag_media_counts" (
	"tag_id" uuid PRIMARY KEY,
	"media_count" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tag_media_counts" ADD CONSTRAINT "tag_media_counts_tag_id_tags_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "tags"("id") ON DELETE CASCADE;
--> statement-breakpoint
LOCK TABLE media_tags IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
INSERT INTO tag_media_counts (tag_id, media_count)
SELECT tag_id, count(DISTINCT media_id) FROM media_tags GROUP BY tag_id;
--> statement-breakpoint
-- Serialize opposite-polarity writes before inspecting the final set of links.
-- NO KEY UPDATE is compatible with FK key-share locks. Deleted tags (including
-- cascades) are absent from tags and their counters are removed by the FK.
CREATE FUNCTION update_tag_media_counts() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changes text;
BEGIN
  changes := CASE TG_OP
    WHEN 'INSERT' THEN 'SELECT tag_id, media_id, 1 AS delta FROM new_links'
    WHEN 'DELETE' THEN 'SELECT tag_id, media_id, -1 AS delta FROM old_links'
    ELSE 'SELECT tag_id, media_id, -1 AS delta FROM old_links UNION ALL
          SELECT tag_id, media_id, 1 AS delta FROM new_links'
  END;
  EXECUTE format('SELECT id FROM tags WHERE id IN (SELECT tag_id FROM (%s) changed)
                  ORDER BY id FOR NO KEY UPDATE', changes);
  -- Reconstruct the previous multiplicity from the current one and the
  -- statement delta. Only crossings of zero change the distinct media count.
  EXECUTE format('
    WITH pairs AS (
      SELECT tag_id, media_id, sum(delta) AS delta
      FROM (%s) changed GROUP BY tag_id, media_id HAVING sum(delta) <> 0
    ), differences AS (
      SELECT p.tag_id, (n > 0)::int - (n > p.delta)::int AS change
      FROM pairs p
      JOIN tags t ON t.id = p.tag_id
      CROSS JOIN LATERAL (
        SELECT count(*) AS n FROM media_tags m
        WHERE m.media_id = p.media_id AND m.tag_id = p.tag_id
      ) remaining
    )
    INSERT INTO tag_media_counts AS c (tag_id, media_count)
    SELECT tag_id, sum(change) FROM differences
    GROUP BY tag_id HAVING sum(change) <> 0 ORDER BY tag_id
    ON CONFLICT (tag_id) DO UPDATE SET media_count = c.media_count + excluded.media_count', changes);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER tag_counts_insert AFTER INSERT ON media_tags
REFERENCING NEW TABLE AS new_links FOR EACH STATEMENT EXECUTE FUNCTION update_tag_media_counts();
--> statement-breakpoint
CREATE TRIGGER tag_counts_delete AFTER DELETE ON media_tags
REFERENCING OLD TABLE AS old_links FOR EACH STATEMENT EXECUTE FUNCTION update_tag_media_counts();
--> statement-breakpoint
CREATE TRIGGER tag_counts_update AFTER UPDATE ON media_tags
REFERENCING OLD TABLE AS old_links NEW TABLE AS new_links FOR EACH STATEMENT EXECUTE FUNCTION update_tag_media_counts();
--> statement-breakpoint
CREATE FUNCTION reset_tag_media_counts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM tag_media_counts;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER tag_counts_truncate AFTER TRUNCATE ON media_tags
FOR EACH STATEMENT EXECUTE FUNCTION reset_tag_media_counts();
