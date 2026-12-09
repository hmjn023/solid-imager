CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
DROP INDEX "idx_media_created_at";--> statement-breakpoint
CREATE INDEX "idx_media_generation_info_prompt_trgm" ON "media_generation_info" USING gin ("prompt" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_media_created_at_id" ON "media" ("created_at","id");--> statement-breakpoint
CREATE INDEX "idx_media_indexed_at_id" ON "media" ("indexed_at","id");--> statement-breakpoint
CREATE INDEX "idx_media_file_name_trgm" ON "media" USING gin ("file_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_media_file_path_trgm" ON "media" USING gin ("file_path" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_media_description_trgm" ON "media" USING gin ("description" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_tags_name_trgm" ON "tags" USING gin ("name" gin_trgm_ops);