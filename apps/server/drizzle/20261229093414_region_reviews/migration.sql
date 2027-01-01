CREATE TABLE "media_region_reviews" (
	"media_id" uuid PRIMARY KEY,
	"source_modified_at" timestamp NOT NULL,
	"source_revision" text NOT NULL,
	"reviewed" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "media_region_reviews" ADD CONSTRAINT "media_region_reviews_media_id_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE CASCADE;
--> statement-breakpoint
INSERT INTO media_region_reviews (media_id, source_modified_at, source_revision)
SELECT DISTINCT ON (r.media_id) r.media_id, r.source_modified_at, r.source_revision
FROM media_regions r JOIN media m ON m.id = r.media_id
WHERE r.kind = 'person' AND r.source_revision IS NOT NULL AND r.source_modified_at = m.modified_at
ORDER BY r.media_id, r.created_at DESC;
