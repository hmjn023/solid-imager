CREATE TABLE "region_image_embeddings" (
	"region_id" uuid,
	"embedding" vector(768) NOT NULL,
	"model" text,
	"version" integer,
	"media_modified_at" timestamp NOT NULL,
	"extracted_at" timestamp NOT NULL,
	CONSTRAINT "region_image_embeddings_pkey" PRIMARY KEY("region_id","model","version")
);
--> statement-breakpoint
ALTER TABLE "region_image_embeddings" ADD CONSTRAINT "region_image_embeddings_region_id_media_regions_id_fkey" FOREIGN KEY ("region_id") REFERENCES "media_regions"("id") ON DELETE CASCADE;