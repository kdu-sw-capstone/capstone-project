CREATE TABLE foreground_site_usage (
 sample_id CHAR(36) PRIMARY KEY,
 user_id BIGINT NOT NULL,
 executor_id CHAR(36) NOT NULL,
 host VARCHAR(253) NOT NULL,
 purpose VARCHAR(16) NOT NULL,
 start_ms BIGINT NOT NULL,
 end_ms BIGINT NOT NULL,
 INDEX foreground_usage_user_range(user_id,start_ms),
 INDEX foreground_usage_executor_range(executor_id,start_ms),
 FOREIGN KEY(user_id) REFERENCES users(id),
 FOREIGN KEY(executor_id) REFERENCES extension_installations(id)
);

CREATE TABLE foreground_usage_opt_in (
 user_id BIGINT PRIMARY KEY,
 FOREIGN KEY(user_id) REFERENCES users(id)
);
