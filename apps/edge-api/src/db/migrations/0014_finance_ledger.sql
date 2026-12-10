CREATE TABLE `finance_bills` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`payee` text,
	`amount_minor` integer NOT NULL,
	`frequency` text NOT NULL,
	`next_due_on` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`note` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "finance_bills_frequency_check" CHECK("finance_bills"."frequency" IN ('weekly','monthly','quarterly','yearly')),
	CONSTRAINT "finance_bills_amount_check" CHECK("finance_bills"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE INDEX `finance_bills_next_due_on_index` ON `finance_bills` (`active`,`next_due_on`);--> statement-breakpoint
CREATE TABLE `finance_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`direction` text NOT NULL,
	`category` text NOT NULL,
	`description` text NOT NULL,
	`counterparty` text,
	`amount_minor` integer NOT NULL,
	`occurred_on` text NOT NULL,
	`method` text NOT NULL,
	`reference` text,
	`note` text,
	`order_id` integer,
	`bill_id` text,
	`bill_due_on` text,
	`recorded_by` text NOT NULL,
	`recorded_by_user_id` integer,
	`voided_at` text,
	`voided_by` text,
	`void_reason` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`bill_id`) REFERENCES `finance_bills`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`recorded_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "finance_entries_direction_check" CHECK("finance_entries"."direction" IN ('in','out')),
	CONSTRAINT "finance_entries_amount_check" CHECK("finance_entries"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `finance_entries_request_id_unique` ON `finance_entries` (`request_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `finance_entries_bill_period_unique` ON `finance_entries` (`bill_id`,`bill_due_on`) WHERE "finance_entries"."bill_id" IS NOT NULL AND "finance_entries"."voided_at" IS NULL;--> statement-breakpoint
CREATE INDEX `finance_entries_occurred_on_index` ON `finance_entries` (`occurred_on`,`id`);--> statement-breakpoint
CREATE INDEX `finance_entries_order_id_index` ON `finance_entries` (`order_id`);