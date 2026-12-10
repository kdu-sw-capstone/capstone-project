CREATE TABLE focus_goal_items (
 user_id BIGINT NOT NULL,
 goal_day DATE NOT NULL,
 goal_name VARCHAR(80) COLLATE utf8mb4_bin NOT NULL,
 saved_at_ms BIGINT NOT NULL,
 PRIMARY KEY (user_id, goal_day, goal_name),
 FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4;