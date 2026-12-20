CREATE TABLE IF NOT EXISTS `browser_handoff_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`secret_hash` text NOT NULL,
	`user_id` text NOT NULL,
	`user_name` text NOT NULL,
	`picture_url` text,
	`team_id` text,
	`target_path` text,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `browser_handoff_tokens_secret_hash_unique` ON `browser_handoff_tokens` (`secret_hash`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_browser_handoff_expires_at` ON `browser_handoff_tokens` (`expires_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_browser_handoff_user_id` ON `browser_handoff_tokens` (`user_id`);
