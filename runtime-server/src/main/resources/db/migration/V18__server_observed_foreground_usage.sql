ALTER TABLE foreground_site_usage ADD COLUMN server_received_ms BIGINT NULL;
ALTER TABLE foreground_site_usage ADD COLUMN server_observed_end_ms BIGINT NULL;
ALTER TABLE foreground_site_usage ADD COLUMN server_observed_ms BIGINT NULL;
CREATE INDEX foreground_usage_observed_range ON foreground_site_usage(user_id,server_observed_end_ms);
ALTER TABLE foreground_usage_opt_in ADD COLUMN observation_reset_ms BIGINT NULL;
