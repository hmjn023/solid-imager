CREATE TABLE "generation_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"plan_id" text NOT NULL,
	"prompt_id" text,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
