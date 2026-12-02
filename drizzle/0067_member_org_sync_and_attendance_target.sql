ALTER TABLE `team_members` ADD `is_org_wide` integer NOT NULL DEFAULT 0;
ALTER TABLE `team_members` ADD `org_member_key` text;
ALTER TABLE `team_members` ADD `is_attendance_target` integer NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS `idx_team_members_org_key` ON `team_members` (`org_member_key`);
