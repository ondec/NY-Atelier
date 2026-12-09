CREATE TABLE `order_reference_counters` (
	`prefix` text PRIMARY KEY NOT NULL,
	`last_number` integer DEFAULT 1000 NOT NULL,
	CONSTRAINT "order_reference_counters_last_number_check" CHECK("order_reference_counters"."last_number" >= 1000)
);
--> statement-breakpoint
INSERT INTO `order_reference_counters` (`prefix`, `last_number`) VALUES ('CUS', 1000), ('ALT', 1000), ('RTW', 1000);
