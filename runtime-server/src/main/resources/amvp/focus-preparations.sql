CREATE TABLE amvp_focus_preparations (
    generation BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    session_uuid CHAR(36) NOT NULL UNIQUE,
    owner_binding_id CHAR(36) NOT NULL,
    executor_id CHAR(36) NOT NULL,
    owner_epoch BIGINT NOT NULL,
    capability_receipt_id CHAR(36) NOT NULL,
    frozen_sha256 CHAR(64) NOT NULL,
    frozen_json LONGTEXT NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    ready_operation_id CHAR(36) NULL,
    writer_fence_id CHAR(36) NULL,
    CHECK (JSON_VALID(frozen_json)),
    FOREIGN KEY (session_uuid) REFERENCES focus_sessions(source_session_id)
);
