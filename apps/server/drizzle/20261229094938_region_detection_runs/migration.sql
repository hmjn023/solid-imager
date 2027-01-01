CREATE TABLE region_detection_batches PARTITION OF flow_runs FOR VALUES IN ('region_detection_parent');
--> statement-breakpoint
CREATE TABLE region_detection_runs PARTITION OF flow_runs FOR VALUES IN ('region_detection');
