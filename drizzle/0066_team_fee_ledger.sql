CREATE TABLE IF NOT EXISTS `team_fee_events` (
  `id` text PRIMARY KEY NOT NULL,
  `team_id` text NOT NULL,
  `title` text NOT NULL,
  `category` text DEFAULT 'club_dues' NOT NULL,
  `default_amount` integer DEFAULT 0 NOT NULL,
  `due_date` text,
  `allowed_methods_json` text DEFAULT '["cash","paypay","bank_transfer"]' NOT NULL,
  `payment_guide` text,
  `status` text DEFAULT 'open' NOT NULL,
  `created_by_user_id` text,
  `created_by_name` text,
  `created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
  `updated_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
  FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_team_fee_events_team_status_due` ON `team_fee_events` (`team_id`, `status`, `due_date`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `team_fee_records` (
  `id` text PRIMARY KEY NOT NULL,
  `fee_event_id` text NOT NULL,
  `team_id` text NOT NULL,
  `target_type` text DEFAULT 'player' NOT NULL,
  `target_id` text NOT NULL,
  `target_name` text NOT NULL,
  `uniform_number` text,
  `amount` integer DEFAULT 0 NOT NULL,
  `status` text DEFAULT 'unpaid' NOT NULL,
  `payment_method` text,
  `payer_note` text,
  `reported_at` integer,
  `reported_by_user_id` text,
  `reported_by_name` text,
  `confirmed_at` integer,
  `confirmed_by_user_id` text,
  `confirmed_by_name` text,
  `admin_note` text,
  `updated_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
  FOREIGN KEY (`fee_event_id`) REFERENCES `team_fee_events`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_team_fee_records_uniq` ON `team_fee_records` (`fee_event_id`, `target_type`, `target_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_team_fee_records_team_event` ON `team_fee_records` (`team_id`, `fee_event_id`);
