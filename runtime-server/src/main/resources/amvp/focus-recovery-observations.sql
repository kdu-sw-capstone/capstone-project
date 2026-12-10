CREATE TABLE amvp_focus_recovery_observations (
    operation_id CHAR(36) COLLATE ascii_bin PRIMARY KEY,
    session_uuid CHAR(36) COLLATE ascii_bin NOT NULL,
    owner_binding_id CHAR(36) COLLATE ascii_bin NOT NULL,
    owner_epoch BIGINT NOT NULL,
    actor_generation BIGINT NOT NULL,
    payload_json LONGTEXT NOT NULL,
    payload_sha256 CHAR(64) COLLATE ascii_bin NOT NULL,
    CHECK (JSON_VALID(payload_json)),
    FOREIGN KEY (operation_id) REFERENCES amvp_focus_controls(operation_id),
    FOREIGN KEY (session_uuid) REFERENCES amvp_focus_runs(session_uuid)
) ENGINE=InnoDB;
