CREATE TABLE reservation_browser_enforcement (
    owner_binding_id CHAR(36) NOT NULL,
    policy_id CHAR(36) NOT NULL,
    sample_id CHAR(36) NOT NULL,
    policy_version BIGINT NOT NULL,
    timezone VARCHAR(64) NOT NULL,
    timezone_version BIGINT NOT NULL,
    observed_ms BIGINT NOT NULL,
    valid_until_ms BIGINT NOT NULL,
    locked_until_ms BIGINT NULL,
    PRIMARY KEY (owner_binding_id, policy_id)
);
