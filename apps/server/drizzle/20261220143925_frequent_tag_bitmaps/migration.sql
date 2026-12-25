CREATE TABLE "tag_bitmaps" (
	"tag_id" uuid,
	"block_no" bigint,
	"bits" bit(4096) NOT NULL,
	CONSTRAINT "tag_bitmaps_pkey" PRIMARY KEY("tag_id","block_no")
);
--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "bitmap_slot" bigint GENERATED ALWAYS AS IDENTITY (sequence name "media_bitmap_slot_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1);--> statement-breakpoint
ALTER TABLE "tag_bitmaps" ADD CONSTRAINT "tag_bitmaps_tag_id_tag_media_counts_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "tag_media_counts"("tag_id") ON DELETE CASCADE;
--> statement-breakpoint
-- Readers see either the old search or all of the backfilled blocks.
LOCK TABLE media_tags IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
CREATE FUNCTION build_tag_bitmap(target uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO tag_bitmaps (tag_id, block_no, bits)
  SELECT target, m.bitmap_slot / 4096,
         bit_or(set_bit(B'0'::bit(4096), (m.bitmap_slot % 4096)::int, 1))
  FROM media_tags t JOIN media m ON m.id = t.media_id
  WHERE t.tag_id = target
  GROUP BY m.bitmap_slot / 4096
$$;
--> statement-breakpoint
SELECT build_tag_bitmap(tag_id) FROM tag_media_counts WHERE media_count >= 512;
--> statement-breakpoint
-- A threshold crossing builds from the final state of the statement. Keep
-- blocks while the count hovers near 512 to avoid rebuilding on every edit.
CREATE FUNCTION manage_tag_bitmap() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.media_count < 384 THEN
    DELETE FROM tag_bitmaps WHERE tag_id = NEW.tag_id;
  ELSIF NEW.media_count >= 512 AND NOT EXISTS
    (SELECT FROM tag_bitmaps WHERE tag_id = NEW.tag_id) THEN
    PERFORM build_tag_bitmap(NEW.tag_id);
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER bitmap_promote AFTER INSERT ON tag_media_counts
FOR EACH ROW WHEN (NEW.media_count >= 512) EXECUTE FUNCTION manage_tag_bitmap();
--> statement-breakpoint
CREATE TRIGGER bitmap_resize AFTER UPDATE ON tag_media_counts
FOR EACH ROW WHEN ((OLD.media_count < 512 AND NEW.media_count >= 512)
  OR (OLD.media_count >= 384 AND NEW.media_count < 384))
EXECUTE FUNCTION manage_tag_bitmap();
--> statement-breakpoint
-- AFTER STATEMENT triggers run in name order. tag_counts_* has already
-- locked the affected tags and promoted/demoted their bitmaps.
CREATE FUNCTION update_tag_bitmaps() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    WITH removed AS (
      SELECT t.tag_id, m.bitmap_slot / 4096 AS block_no,
             bit_or(set_bit(B'0'::bit(4096), (m.bitmap_slot % 4096)::int, 1)) AS mask
      FROM old_links t JOIN media m ON m.id = t.media_id
      WHERE t.tag_id IN (SELECT tag_id FROM tag_bitmaps)
        AND NOT EXISTS (SELECT FROM media_tags current_link
          WHERE current_link.media_id = t.media_id AND current_link.tag_id = t.tag_id)
      GROUP BY t.tag_id, m.bitmap_slot / 4096
    )
    UPDATE tag_bitmaps b SET bits = b.bits & ~r.mask
    FROM removed r WHERE b.tag_id = r.tag_id AND b.block_no = r.block_no;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    INSERT INTO tag_bitmaps AS b (tag_id, block_no, bits)
    SELECT t.tag_id, m.bitmap_slot / 4096,
           bit_or(set_bit(B'0'::bit(4096), (m.bitmap_slot % 4096)::int, 1))
    FROM new_links t JOIN media m ON m.id = t.media_id
    WHERE t.tag_id IN (SELECT tag_id FROM tag_bitmaps)
    GROUP BY t.tag_id, m.bitmap_slot / 4096
    ORDER BY 1, 2
    ON CONFLICT (tag_id, block_no) DO UPDATE SET bits = b.bits | excluded.bits
    WHERE b.bits & excluded.bits <> excluded.bits;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER tag_sets_insert AFTER INSERT ON media_tags
REFERENCING NEW TABLE AS new_links FOR EACH STATEMENT EXECUTE FUNCTION update_tag_bitmaps();
--> statement-breakpoint
CREATE TRIGGER tag_sets_update AFTER UPDATE ON media_tags
REFERENCING OLD TABLE AS old_links NEW TABLE AS new_links FOR EACH STATEMENT EXECUTE FUNCTION update_tag_bitmaps();
--> statement-breakpoint
CREATE TRIGGER tag_sets_delete AFTER DELETE ON media_tags
REFERENCING OLD TABLE AS old_links FOR EACH STATEMENT EXECUTE FUNCTION update_tag_bitmaps();
--> statement-breakpoint
-- Cascaded link deletes can no longer join the deleted parent. Clear its
-- slots using the media transition table instead.
CREATE FUNCTION clear_deleted_media_bits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  WITH removed AS (
    SELECT bitmap_slot / 4096 AS block_no,
           bit_or(set_bit(B'0'::bit(4096), (bitmap_slot % 4096)::int, 1)) AS mask
    FROM old_media GROUP BY bitmap_slot / 4096
  )
  UPDATE tag_bitmaps b SET bits = b.bits & ~r.mask
  FROM removed r WHERE b.block_no = r.block_no AND (b.bits & r.mask) <> B'0'::bit(4096);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER tag_sets_media_delete AFTER DELETE ON media
REFERENCING OLD TABLE AS old_media FOR EACH STATEMENT EXECUTE FUNCTION clear_deleted_media_bits();
