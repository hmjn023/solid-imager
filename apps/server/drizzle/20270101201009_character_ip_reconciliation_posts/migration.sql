CREATE TABLE "character_ip_reconciliation_posts" (
	"media_id" uuid,
	"post_id" bigint,
	"copyrights" text[] NOT NULL,
	CONSTRAINT "character_ip_reconciliation_posts_pkey" PRIMARY KEY("media_id","post_id")
);
--> statement-breakpoint
ALTER TABLE "character_ip_reconciliation_posts" ADD CONSTRAINT "character_ip_reconciliation_posts_media_id_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE CASCADE;