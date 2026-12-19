CREATE TABLE "media_publications" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"source_id" uuid NOT NULL,
	"source_path" text NOT NULL,
	"file_path" text NOT NULL,
	"stage" text NOT NULL,
	"identity" text NOT NULL,
	"intent" jsonb NOT NULL,
	"committed" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "media_publications" ADD CONSTRAINT "media_publications_source_id_media_sources_id_fkey" FOREIGN KEY ("source_id") REFERENCES "media_sources"("id") ON DELETE CASCADE;