ALTER TABLE `team_special_events` ADD `results_visibility` text NOT NULL DEFAULT 'all';
ALTER TABLE `team_special_events` ADD `result_viewer_member_ids_json` text NOT NULL DEFAULT '[]';
