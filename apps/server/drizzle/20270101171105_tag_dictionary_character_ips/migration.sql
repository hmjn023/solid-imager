CREATE TABLE "tag_dictionary_character_ips" (
	"character_name" text,
	"ip_name" text,
	CONSTRAINT "tag_dictionary_character_ips_pkey" PRIMARY KEY("character_name","ip_name")
);
--> statement-breakpoint
CREATE INDEX "idx_tag_dictionary_character_ips_ip_name" ON "tag_dictionary_character_ips" ("ip_name");