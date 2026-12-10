ALTER TABLE daily_focus_goals
 DROP CHECK daily_focus_goals_chk_1,
 ADD CONSTRAINT daily_focus_goals_minutes_check
 CHECK (goal_minutes IS NULL OR goal_minutes BETWEEN 1 AND 1499);
