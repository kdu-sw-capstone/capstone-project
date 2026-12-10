CREATE TABLE IF NOT EXISTS installation_build_reports (
    executor_id CHAR(36) PRIMARY KEY,
    user_id BIGINT NOT NULL,
    owner_binding_id CHAR(36) NOT NULL,
    client_version VARCHAR(40) NOT NULL,
    artifact_sha256 CHAR(64) NOT NULL,
    valid_until DATETIME(3) NOT NULL,
    FOREIGN KEY (executor_id) REFERENCES extension_installations(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
