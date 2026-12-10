CREATE TABLE browser_site_catalogues (
  owner_id BIGINT NOT NULL, executor_id CHAR(36) NOT NULL, auth_version BIGINT NOT NULL, family_id CHAR(36) NOT NULL,
  configuration_id CHAR(36) NOT NULL UNIQUE, revision BIGINT NOT NULL, source_sha256 CHAR(64) NOT NULL,
  server_instance CHAR(36) NOT NULL, issued_ms BIGINT NOT NULL, expires_ms BIGINT NOT NULL,
  PRIMARY KEY(owner_id,executor_id)
);
