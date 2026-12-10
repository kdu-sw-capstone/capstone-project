CREATE TABLE retired_focus_cleanup_approvals (
    executor_id CHAR(36) PRIMARY KEY,
    approval_id CHAR(36) NOT NULL UNIQUE,
    web_session_hash CHAR(64) NOT NULL,
    user_id BIGINT NOT NULL,
    auth_version BIGINT NOT NULL,
    retirement_id CHAR(36) NOT NULL,
    scope_sha256 CHAR(64) NOT NULL,
    code_challenge VARCHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    consumed_at DATETIME(3),
    FOREIGN KEY (executor_id) REFERENCES focus_executor_retirements(executor_id),
    FOREIGN KEY (retirement_id) REFERENCES focus_executor_retirements(operation_id)
);
