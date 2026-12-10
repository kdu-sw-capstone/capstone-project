-- Optional regular-browser focus contract, maintained in its own Flyway history.
CREATE TABLE browser_focus_apply_tickets (
    nonce_hash CHAR(64) PRIMARY KEY,
    command_id CHAR(36) NOT NULL UNIQUE,
    user_id BIGINT NOT NULL,
    auth_version BIGINT NOT NULL,
    family_id CHAR(36) NOT NULL,
    server_instance CHAR(36) NOT NULL,
    purpose VARCHAR(32) NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    used_at DATETIME(3),
    start_request_key CHAR(36) NOT NULL,
    mode VARCHAR(24) NOT NULL,
    nonce_cipher VARCHAR(256) NOT NULL,
    original_id CHAR(36) NOT NULL UNIQUE,
    consumed_original_sha256 CHAR(64),
    UNIQUE (user_id,start_request_key),
    FOREIGN KEY (command_id) REFERENCES execution_commands(id)
);
