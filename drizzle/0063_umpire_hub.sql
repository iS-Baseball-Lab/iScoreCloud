-- 0063_umpire_hub.sql
-- 審判スキル・資格・所有用具台帳、試合別2/3/4人制審判クルー割当、および連盟派遣・講習実績テーブルの新設
CREATE TABLE IF NOT EXISTS `team_umpire_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL REFERENCES `teams`(`id`) ON DELETE cascade,
	`member_id` text NOT NULL,
	`member_name` text NOT NULL,
	`certification` text DEFAULT 'none' NOT NULL,
	`can_plate` integer DEFAULT 0 NOT NULL,
	`plate_scope` text DEFAULT 'none' NOT NULL,
	`can_first_third` integer DEFAULT 0 NOT NULL,
	`can_second` integer DEFAULT 0 NOT NULL,
	`can_league_dispatch` integer DEFAULT 0 NOT NULL,
	`experience_years` integer,
	`owned_gear_json` text DEFAULT '[]' NOT NULL,
	`availability_note` text,
	`updated_by_user_id` text,
	`updated_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_umpire_profiles_team_member_uniq` ON `team_umpire_profiles` (`team_id`, `member_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_umpire_profiles_team_id` ON `team_umpire_profiles` (`team_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `match_umpire_plans` (
	`match_id` text PRIMARY KEY NOT NULL REFERENCES `matches`(`id`) ON DELETE cascade,
	`team_id` text NOT NULL REFERENCES `teams`(`id`) ON DELETE cascade,
	`crew_size` integer DEFAULT 4 NOT NULL,
	`arrangement_mode` text DEFAULT 'mutual' NOT NULL,
	`slots_json` text DEFAULT '[]' NOT NULL,
	`ground_rule_memo` text,
	`updated_by_name` text,
	`updated_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_match_umpire_plans_team_id` ON `match_umpire_plans` (`team_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `umpire_dispatch_records` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL REFERENCES `teams`(`id`) ON DELETE cascade,
	`dispatch_date` text NOT NULL,
	`start_time` text,
	`end_time` text,
	`dispatch_type` text DEFAULT 'league_game' NOT NULL,
	`status` text DEFAULT 'scheduled' NOT NULL,
	`title` text NOT NULL,
	`league_or_tournament` text,
	`venue_name` text,
	`match_card_text` text,
	`crew_size` integer DEFAULT 4 NOT NULL,
	`assignments_json` text DEFAULT '[]' NOT NULL,
	`belongings_or_uniform` text,
	`important_notice` text,
	`notes` text,
	`created_by_user_id` text,
	`created_by_name` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_umpire_dispatches_team_date_status` ON `umpire_dispatch_records` (`team_id`, `dispatch_date`, `status`);
