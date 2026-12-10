CREATE TABLE focus_executor_retirements (
    executor_id CHAR(36) PRIMARY KEY,
    user_id BIGINT NOT NULL,
    session_id BIGINT NOT NULL UNIQUE,
    release_command_id CHAR(36) NOT NULL UNIQUE,
    release_revision BIGINT NOT NULL,
    successor_executor_id CHAR(36) NOT NULL,
    operation_id CHAR(36) NOT NULL UNIQUE,
    retired_at DATETIME(3) NOT NULL,
    release_confirmed_at DATETIME(3),
    FOREIGN KEY (session_id, user_id, executor_id) REFERENCES focus_sessions(id, user_id, executor_id),
    FOREIGN KEY (release_command_id) REFERENCES execution_commands(id),
    FOREIGN KEY (successor_executor_id) REFERENCES extension_installations(id)
);
