CREATE TABLE "media_region_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"region_id" uuid NOT NULL,
	"tag_id" uuid,
	"character_id" uuid,
	"ip_id" uuid,
	"author_id" uuid,
	"category_id" uuid,
	"project_id" uuid,
	"collection_id" uuid,
	"origin" text DEFAULT 'manual' NOT NULL,
	"confidence" real,
	CONSTRAINT "media_region_links_region_id_tag_id_unique" UNIQUE("region_id","tag_id"),
	CONSTRAINT "media_region_links_region_id_character_id_unique" UNIQUE("region_id","character_id"),
	CONSTRAINT "media_region_links_region_id_ip_id_unique" UNIQUE("region_id","ip_id"),
	CONSTRAINT "media_region_links_region_id_author_id_unique" UNIQUE("region_id","author_id"),
	CONSTRAINT "media_region_links_region_id_category_id_unique" UNIQUE("region_id","category_id"),
	CONSTRAINT "media_region_links_region_id_project_id_unique" UNIQUE("region_id","project_id"),
	CONSTRAINT "media_region_links_region_id_collection_id_unique" UNIQUE("region_id","collection_id"),
	CONSTRAINT "one_region_target" CHECK (num_nonnulls("tag_id","character_id","ip_id","author_id","category_id","project_id","collection_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "media_regions" ADD COLUMN "state" text DEFAULT 'candidate' NOT NULL;--> statement-breakpoint
ALTER TABLE "media_regions" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "media_regions" ADD COLUMN "detection_key" text;--> statement-breakpoint
ALTER TABLE "media_regions" ADD COLUMN "source_revision" text;--> statement-breakpoint
ALTER TABLE "media_regions" ADD COLUMN "source_width" integer;--> statement-breakpoint
ALTER TABLE "media_regions" ADD COLUMN "source_height" integer;--> statement-breakpoint
ALTER TABLE "media_regions" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "media_regions" ADD COLUMN "manual_reason" text;--> statement-breakpoint
ALTER TABLE "media_regions" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "media_regions" ADD COLUMN "favorite" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "media_regions" ADD COLUMN "rating" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "media_regions" ADD COLUMN "viewed_at" timestamp;--> statement-breakpoint
ALTER TABLE "media_regions" ADD CONSTRAINT "media_regions_detection_key_key" UNIQUE("detection_key");--> statement-breakpoint
ALTER TABLE "media_region_links" ADD CONSTRAINT "media_region_links_region_id_media_regions_id_fkey" FOREIGN KEY ("region_id") REFERENCES "media_regions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "media_region_links" ADD CONSTRAINT "media_region_links_tag_id_tags_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "tags"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "media_region_links" ADD CONSTRAINT "media_region_links_character_id_characters_id_fkey" FOREIGN KEY ("character_id") REFERENCES "characters"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "media_region_links" ADD CONSTRAINT "media_region_links_ip_id_ips_id_fkey" FOREIGN KEY ("ip_id") REFERENCES "ips"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "media_region_links" ADD CONSTRAINT "media_region_links_author_id_authors_id_fkey" FOREIGN KEY ("author_id") REFERENCES "authors"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "media_region_links" ADD CONSTRAINT "media_region_links_category_id_categories_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "media_region_links" ADD CONSTRAINT "media_region_links_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "media_region_links" ADD CONSTRAINT "media_region_links_collection_id_collections_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "media_regions" ADD CONSTRAINT "media_regions_rating" CHECK ("rating" BETWEEN 0 AND 5);--> statement-breakpoint
ALTER TABLE "media_regions" ADD CONSTRAINT "media_regions_state" CHECK ("state" IN ('candidate','registered','excluded'));