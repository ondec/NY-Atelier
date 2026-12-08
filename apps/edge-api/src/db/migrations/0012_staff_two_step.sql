CREATE TABLE `staff_recovery_codes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`hash` text NOT NULL,
	`used_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_recovery_codes_hash_unique` ON `staff_recovery_codes` (`hash`);--> statement-breakpoint
CREATE INDEX `staff_recovery_codes_user_id_index` ON `staff_recovery_codes` (`user_id`);--> statement-breakpoint
CREATE TABLE `staff_sign_in_challenges` (
	`hash` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`auth_version` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `staff_sign_in_challenges_user_id_index` ON `staff_sign_in_challenges` (`user_id`);--> statement-breakpoint
CREATE TABLE `staff_two_factor` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`secret` text NOT NULL,
	`confirmed_at` text,
	`last_step` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
