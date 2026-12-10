CREATE TABLE reservation_browser_usage (
    policy_id CHAR(36) COLLATE ascii_bin NOT NULL,
    owner_binding_id CHAR(36) COLLATE ascii_bin NOT NULL,
    sample_id CHAR(36) COLLATE ascii_bin NOT NULL,
    fingerprint CHAR(64) COLLATE ascii_bin NOT NULL,
    start_ms BIGINT NOT NULL,
    end_ms BIGINT NOT NULL,
    timezone VARCHAR(80) NOT NULL,
    timezone_version BIGINT NOT NULL,
    PRIMARY KEY (policy_id, sample_id),
    KEY reservation_browser_usage_read (owner_binding_id, policy_id, start_ms, end_ms),
    CHECK (start_ms >= 0 AND end_ms > start_ms)
) ENGINE=InnoDB;
