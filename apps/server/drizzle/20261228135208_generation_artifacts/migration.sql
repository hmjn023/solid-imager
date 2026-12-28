CREATE TABLE "generation_artifacts" (
	"media_id" uuid PRIMARY KEY,
	"run_id" uuid NOT NULL,
	"artifact_id" text NOT NULL,
	"output" jsonb NOT NULL,
	CONSTRAINT "generation_artifact_identity" UNIQUE("run_id","artifact_id")
);
--> statement-breakpoint
ALTER TABLE "generation_artifacts" ADD CONSTRAINT "generation_artifacts_media_id_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "generation_artifacts" ADD CONSTRAINT "generation_artifacts_run_id_generation_runs_id_fkey" FOREIGN KEY ("run_id") REFERENCES "generation_runs"("id");