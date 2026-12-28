CREATE TABLE "generation_presets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"character_id" uuid,
	"settings" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "generation_presets_kind_idx" ON "generation_presets" ("kind");--> statement-breakpoint
CREATE INDEX "generation_presets_character_idx" ON "generation_presets" ("character_id");