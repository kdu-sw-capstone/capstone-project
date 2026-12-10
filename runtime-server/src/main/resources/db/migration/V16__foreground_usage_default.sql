ALTER TABLE foreground_usage_opt_in ADD COLUMN collection_enabled BOOLEAN NOT NULL DEFAULT TRUE;
UPDATE foreground_usage_opt_in SET all_sites=TRUE;
