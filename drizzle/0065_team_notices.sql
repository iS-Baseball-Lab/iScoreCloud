CREATE TABLE IF NOT EXISTS `team_notices` (
  `id` text PRIMARY KEY NOT NULL,
  `team_id` text NOT NULL,
  `title` text NOT NULL,
  `content` text NOT NULL,
  `category` text DEFAULT 'general' NOT NULL,
  `is_pinned` integer DEFAULT 0 NOT NULL,
  `pin_until_date` text,
  `target_scope` text DEFAULT 'all' NOT NULL,
  `target_member_ids_json` text DEFAULT '[]' NOT NULL,
  `require_ack` integer DEFAULT 1 NOT NULL,
  `image_url` text,
  `pdf_url` text,
  `pdf_name` text,
  `created_by_user_id` text,
  `created_by_name` text,
  `created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
  `updated_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
  FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_team_notices_team_pinned_created` ON `team_notices` (`team_id`, `is_pinned`, `created_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `team_notice_reads` (
  `id` text PRIMARY KEY NOT NULL,
  `notice_id` text NOT NULL,
  `team_id` text NOT NULL,
  `member_id` text NOT NULL,
  `user_id` text,
  `reader_name` text NOT NULL,
  `confirmed_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
  FOREIGN KEY (`notice_id`) REFERENCES `team_notices`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_team_notice_reads_uniq` ON `team_notice_reads` (`notice_id`, `member_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_team_notice_reads_team_notice` ON `team_notice_reads` (`team_id`, `notice_id`);
