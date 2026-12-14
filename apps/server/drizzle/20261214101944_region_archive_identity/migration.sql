ALTER TABLE "media_regions" ADD COLUMN "archive_id" uuid;--> statement-breakpoint
ALTER TABLE "media_regions" ADD CONSTRAINT "media_regions_media_id_archive_id_unique" UNIQUE("media_id","archive_id");