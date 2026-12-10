ALTER TABLE focus_executor_retirements
    MODIFY release_command_id CHAR(36) NULL,
    ADD COLUMN coordinated_end_id CHAR(36) NULL UNIQUE,
    ADD CONSTRAINT chk_retirement_protocol CHECK
        ((release_command_id IS NULL) <> (coordinated_end_id IS NULL));

CREATE TABLE focus_executor_presence (
    executor_id CHAR(36) NOT NULL,
    user_id BIGINT NOT NULL,
    observed_at DATETIME(3) NOT NULL,
    PRIMARY KEY(executor_id,user_id),
    FOREIGN KEY(executor_id) REFERENCES extension_installations(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
);
