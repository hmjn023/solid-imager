CREATE TABLE region_runs PARTITION OF flow_runs FOR VALUES IN ('region_tagging');
