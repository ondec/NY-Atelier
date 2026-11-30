CREATE TABLE `catalogue_movements` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`payload` text NOT NULL,
	CONSTRAINT "catalogue_movements_payload_json" CHECK(json_valid("catalogue_movements"."payload"))
);
--> statement-breakpoint
ALTER TABLE `catalogue_colours` ADD `listed` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `catalogue_colours` ADD `sort_order` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `catalogue_stock` ADD `payload` text;--> statement-breakpoint
ALTER TABLE `studio_catalogues` ADD `update_nonce` text;