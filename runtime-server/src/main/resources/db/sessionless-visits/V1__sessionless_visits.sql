CREATE TABLE sessionless_observation_scopes (
  fence BIGINT PRIMARY KEY AUTO_INCREMENT, owner_id BIGINT NOT NULL, executor_id CHAR(36) NOT NULL,
  auth_version BIGINT NOT NULL, family_id CHAR(36) NOT NULL, server_instance CHAR(36) NOT NULL,
  last_session BIGINT NOT NULL, sites_sha256 CHAR(64) NOT NULL, sites_view LONGTEXT NOT NULL,
  issued_ms BIGINT NOT NULL, expires_ms BIGINT NOT NULL,
  INDEX ix_sl_scope (owner_id,executor_id,fence)
);
CREATE TABLE sessionless_visits (
  event_id CHAR(36) PRIMARY KEY, owner_id BIGINT NOT NULL, executor_id CHAR(36) NOT NULL, family_id CHAR(36) NOT NULL, auth_version BIGINT NOT NULL,
  navigation_id CHAR(36) NOT NULL, document_id CHAR(36) NOT NULL, fence BIGINT NOT NULL, site_id BIGINT NOT NULL,
  target_host VARCHAR(253) NOT NULL, policy_version BIGINT NOT NULL, effect VARCHAR(8) NOT NULL,
  committed_ms DOUBLE PRECISION NOT NULL, payload_sha256 CHAR(64) NOT NULL, policy_view LONGTEXT NOT NULL,
  UNIQUE(owner_id,executor_id,navigation_id), UNIQUE(owner_id,executor_id,document_id),
  INDEX ix_sl_member_time(owner_id,committed_ms),
  FOREIGN KEY(fence) REFERENCES sessionless_observation_scopes(fence)
);
