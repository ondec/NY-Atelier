CREATE TABLE `notification_failures` (
	`id` text PRIMARY KEY NOT NULL,
	`consultation_id` text,
	`version` integer,
	`kind` text,
	`failed_at` text NOT NULL,
	`alerted_at` text
);
--> statement-breakpoint
CREATE INDEX `notification_failures_alert_index` ON `notification_failures` (`alerted_at`,`failed_at`);