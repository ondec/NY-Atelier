CREATE TABLE `customer_passkey_ceremonies` (
	`id` text PRIMARY KEY NOT NULL,
	`purpose` text NOT NULL,
	`options` text NOT NULL,
	`expires_at` text NOT NULL,
	CONSTRAINT "customer_ceremonies_options_json" CHECK(json_valid("customer_passkey_ceremonies"."options"))
);
--> statement-breakpoint
CREATE INDEX `customer_ceremonies_expiry` ON `customer_passkey_ceremonies` (`expires_at`);--> statement-breakpoint
ALTER TABLE `customer_sign_in_challenges` ADD `delivery_payload` text;--> statement-breakpoint
ALTER TABLE `customer_sign_in_challenges` ADD `verification_nonce` text;--> statement-breakpoint
ALTER TABLE `passkeys` ADD `version` integer DEFAULT 1 NOT NULL;