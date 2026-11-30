CREATE TABLE `operation_runs` (
	`key` text PRIMARY KEY NOT NULL,
	`nonce` text NOT NULL,
	`state` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`completed_at` text
);
