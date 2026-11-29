CREATE TABLE `catalogue_collections` (
	`id` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "catalogue_collections_payload_json" CHECK(json_valid("catalogue_collections"."payload"))
);
--> statement-breakpoint
CREATE TABLE `catalogue_colours` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`colour` text NOT NULL,
	`fabric` text DEFAULT '' NOT NULL,
	`payload` text NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `catalogue_products`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "catalogue_colours_payload_json" CHECK(json_valid("catalogue_colours"."payload"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalogue_colours_product_colour_fabric` ON `catalogue_colours` (`product_id`,`colour`,`fabric`);--> statement-breakpoint
CREATE TABLE `catalogue_products` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`price_minor` integer NOT NULL,
	`payload` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "catalogue_products_payload_json" CHECK(json_valid("catalogue_products"."payload"))
);
--> statement-breakpoint
CREATE TABLE `catalogue_revisions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`created_by` integer,
	`payload_key` text,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalogue_revisions_revision_unique` ON `catalogue_revisions` (`revision`);--> statement-breakpoint
CREATE TABLE `catalogue_stock` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`colour_id` text NOT NULL,
	`size` text NOT NULL,
	`sku` text NOT NULL,
	`quantity` integer DEFAULT 0 NOT NULL,
	`stock_verified` integer DEFAULT true NOT NULL,
	`reorder_at` integer DEFAULT 0 NOT NULL,
	`location` text,
	`version` integer DEFAULT 1 NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `catalogue_products`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`colour_id`) REFERENCES `catalogue_colours`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "catalogue_stock_quantity_nonnegative" CHECK("catalogue_stock"."quantity" >= 0),
	CONSTRAINT "catalogue_stock_verified_bool" CHECK("catalogue_stock"."stock_verified" IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX `catalogue_stock_product_index` ON `catalogue_stock` (`product_id`);--> statement-breakpoint
CREATE TABLE `consultations` (
	`id` text PRIMARY KEY NOT NULL,
	`method` text NOT NULL,
	`purpose` text NOT NULL,
	`preferredDate` text NOT NULL,
	`preferredTime` text NOT NULL,
	`notes` text,
	`status` text NOT NULL,
	`options` text,
	`confirmedDate` text,
	`confirmedTime` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text,
	`updated_at` text,
	`customer_id` integer,
	`source` text,
	`contact_name` text,
	`contact_email` text,
	`contact_phone` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "consultations_options_json" CHECK("consultations"."options" IS NULL OR json_valid("consultations"."options"))
);
--> statement-breakpoint
CREATE TABLE `customer_auth_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`customer_id` integer,
	`type` text NOT NULL,
	`channel` text,
	`details` text,
	`ip` text,
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "customer_auth_events_details_json" CHECK("customer_auth_events"."details" IS NULL OR json_valid("customer_auth_events"."details"))
);
--> statement-breakpoint
CREATE INDEX `customer_auth_events_customer_id_created_at_index` ON `customer_auth_events` (`customer_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `customer_measurements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`request_id` text NOT NULL,
	`customer_id` integer NOT NULL,
	`measured_on` text NOT NULL,
	`values` text NOT NULL,
	`notes` text,
	`created_at` text,
	`updated_at` text,
	`garment_type` text,
	`additional_measurements` text,
	`recorded_unit` text DEFAULT 'cm' NOT NULL,
	`pieces` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "customer_measurements_values_json" CHECK(json_valid("customer_measurements"."values")),
	CONSTRAINT "customer_measurements_additional_measurements_json" CHECK("customer_measurements"."additional_measurements" IS NULL OR json_valid("customer_measurements"."additional_measurements")),
	CONSTRAINT "customer_measurements_pieces_json" CHECK("customer_measurements"."pieces" IS NULL OR json_valid("customer_measurements"."pieces"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customer_measurements_request_id_unique` ON `customer_measurements` (`request_id`);--> statement-breakpoint
CREATE INDEX `customer_measurements_customer_id_measured_on_id_index` ON `customer_measurements` (`customer_id`,`measured_on`,`id`);--> statement-breakpoint
CREATE TABLE `customer_sign_in_challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`channel` text NOT NULL,
	`destination` text NOT NULL,
	`code_hash` text NOT NULL,
	`link_hash` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`expires_at` text NOT NULL,
	`consumed_at` text,
	`ip` text,
	`created_at` text,
	`updated_at` text,
	`password_hash` text
);
--> statement-breakpoint
CREATE INDEX `customer_sign_in_challenges_destination_created_at_index` ON `customer_sign_in_challenges` (`destination`,`created_at`);--> statement-breakpoint
CREATE TABLE `customers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`created_at` text,
	`updated_at` text,
	`email` text,
	`phone` text,
	`account_reference` text,
	`phone_e164` text,
	`email_verified_at` text,
	`phone_verified_at` text,
	`first_signed_in_at` text,
	`last_signed_in_at` text,
	`password` text,
	`password_changed_at` text
);
--> statement-breakpoint
CREATE INDEX `customers_name_id_index` ON `customers` (`name`,`id`);--> statement-breakpoint
CREATE INDEX `customers_phone_e164_index` ON `customers` (`phone_e164`);--> statement-breakpoint
CREATE UNIQUE INDEX `customers_account_reference_unique` ON `customers` (`account_reference`);--> statement-breakpoint
CREATE UNIQUE INDEX `customers_email_unique` ON `customers` (`email`);--> statement-breakpoint
CREATE TABLE `delivery_start_points` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`address` text,
	`latitude` real NOT NULL,
	`longitude` real NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text,
	`updated_at` text,
	CONSTRAINT "delivery_start_points_active_bool" CHECK("delivery_start_points"."active" IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `delivery_zones` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`min_days` integer NOT NULL,
	`max_days` integer NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text,
	`updated_at` text,
	CONSTRAINT "delivery_zones_active_bool" CHECK("delivery_zones"."active" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `delivery_zones_name_unique` ON `delivery_zones` (`name`);--> statement-breakpoint
CREATE TABLE `fitting_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`measurement_id` integer NOT NULL,
	`path` text NOT NULL,
	`name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size` integer NOT NULL,
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`measurement_id`) REFERENCES `customer_measurements`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `order_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` integer NOT NULL,
	`path` text NOT NULL,
	`name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size` integer NOT NULL,
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `order_attachments_order_id_created_at_index` ON `order_attachments` (`order_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `order_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`order_item_id` integer,
	`title` text NOT NULL,
	`explanation` text,
	`occurred_at` text NOT NULL,
	`client_visible` integer DEFAULT true NOT NULL,
	`created_at` text,
	`updated_at` text,
	`stage_key` text,
	`action_key` text,
	`action_type` text,
	`request_hash` text,
	`notified_at` text,
	`external_channel` text,
	`external_status` text,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`order_item_id`) REFERENCES `order_items`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "order_events_client_visible_bool" CHECK("order_events"."client_visible" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_events_action_key_unique` ON `order_events` (`action_key`);--> statement-breakpoint
CREATE TABLE `order_items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`garment_name` text NOT NULL,
	`wearer_name` text,
	`status` text NOT NULL,
	`expected_completion_date` text,
	`completed_at` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`customer_id` integer NOT NULL,
	`reference` text NOT NULL,
	`category` text NOT NULL,
	`status` text NOT NULL,
	`expected_completion_date` text,
	`date_change_explanation` text,
	`fulfilment_method` text,
	`fulfilment_status` text,
	`payment_status` text,
	`client_action` text,
	`completed_at` text,
	`created_at` text,
	`updated_at` text,
	`service_offering` text,
	`consultation_id` text,
	`measurement_id` integer,
	`workflow_stage` text,
	`workflow_version` integer DEFAULT 1 NOT NULL,
	`handover_instructions` text,
	`courier_name` text,
	`tracking_reference` text,
	`source` text,
	`delivery_recipient_name` text,
	`delivery_phone` text,
	`delivery_address` text,
	`delivery_area` text,
	`delivery_gps_code` text,
	`delivery_directions` text,
	`delivery_latitude` real,
	`delivery_longitude` real,
	`specifications` text,
	`assigned_tailor_id` integer,
	`assigned_at` text,
	`created_by_id` integer,
	`sent_to_production_at` text,
	`sent_to_production_by_id` integer,
	`returned_from_production_at` text,
	`production_return_reason` text,
	`original_category` text,
	`assigned_courier_id` integer,
	`courier_assigned_at` text,
	`delivery_zone_id` integer,
	`delivery_due_from` text,
	`delivery_due_by` text,
	`handed_to_front_desk_at` text,
	`store` text,
	`request_id` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`consultation_id`) REFERENCES `consultations`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`measurement_id`) REFERENCES `customer_measurements`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`assigned_tailor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`sent_to_production_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`assigned_courier_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`delivery_zone_id`) REFERENCES `delivery_zones`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_request_id_unique` ON `orders` (`request_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `orders_reference_unique` ON `orders` (`reference`);--> statement-breakpoint
CREATE UNIQUE INDEX `orders_consultation_id_unique` ON `orders` (`consultation_id`);--> statement-breakpoint
CREATE INDEX `orders_category_sent_to_production_at_index` ON `orders` (`category`,`sent_to_production_at`);--> statement-breakpoint
CREATE TABLE `passkeys` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`credential_id` text NOT NULL,
	`credential` text NOT NULL,
	`last_used_at` text,
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "passkeys_credential_json" CHECK(json_valid("passkeys"."credential"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `passkeys_credential_id_unique` ON `passkeys` (`credential_id`);--> statement-breakpoint
CREATE INDEX `passkeys_user_id_index` ON `passkeys` (`user_id`);--> statement-breakpoint
CREATE TABLE `personal_access_tokens` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tokenable_type` text NOT NULL,
	`tokenable_id` integer NOT NULL,
	`name` text NOT NULL,
	`token` text NOT NULL,
	`abilities` text,
	`last_used_at` text,
	`expires_at` text,
	`created_at` text,
	`updated_at` text,
	CONSTRAINT "personal_access_tokens_abilities_json" CHECK("personal_access_tokens"."abilities" IS NULL OR json_valid("personal_access_tokens"."abilities"))
);
--> statement-breakpoint
CREATE INDEX `personal_access_tokens_expires_at_index` ON `personal_access_tokens` (`expires_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `personal_access_tokens_token_unique` ON `personal_access_tokens` (`token`);--> statement-breakpoint
CREATE INDEX `personal_access_tokens_tokenable_type_tokenable_id_index` ON `personal_access_tokens` (`tokenable_type`,`tokenable_id`);--> statement-breakpoint
CREATE TABLE `rate_limit_counters` (
	`key` text PRIMARY KEY NOT NULL,
	`hits` integer NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `rate_limit_counters_expiry_index` ON `rate_limit_counters` (`expires_at`);--> statement-breakpoint
CREATE TABLE `salary_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`period_start` text NOT NULL,
	`period_end` text NOT NULL,
	`prepared_by` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`entries` text NOT NULL,
	`approved_by` text,
	`approved_at` text,
	`created_at` text,
	`updated_at` text,
	CONSTRAINT "salary_batches_entries_json" CHECK(json_valid("salary_batches"."entries"))
);
--> statement-breakpoint
CREATE INDEX `salary_batches_created_at_id_index` ON `salary_batches` (`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `salary_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`request_id` text NOT NULL,
	`batch_id` text NOT NULL,
	`action` text NOT NULL,
	`actor` text NOT NULL,
	`note` text,
	`snapshot` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`batch_id`) REFERENCES `salary_batches`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "salary_events_snapshot_json" CHECK("salary_events"."snapshot" IS NULL OR json_valid("salary_events"."snapshot"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `salary_events_request_id_unique` ON `salary_events` (`request_id`);--> statement-breakpoint
CREATE TABLE `salary_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`paid_on` text NOT NULL,
	`method` text NOT NULL,
	`reference` text NOT NULL,
	`recorded_by` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`batch_id`) REFERENCES `salary_batches`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE TABLE `size_chart_publications` (
	`id` integer PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`revision` integer NOT NULL,
	`created_at` text,
	`updated_at` text,
	CONSTRAINT "size_chart_publications_payload_json" CHECK(json_valid("size_chart_publications"."payload"))
);
--> statement-breakpoint
CREATE TABLE `staff_activation_tokens` (
	`hash` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_activation_tokens_user_id_unique` ON `staff_activation_tokens` (`user_id`);--> statement-breakpoint
CREATE TABLE `staff_members` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`job_title` text NOT NULL,
	`salary_eligible` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`user_id` integer,
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "staff_members_salary_eligible_bool" CHECK("staff_members"."salary_eligible" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_members_user_id_unique` ON `staff_members` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `staff_members_name_unique` ON `staff_members` (`name`);--> statement-breakpoint
CREATE TABLE `studio_catalogue_backups` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`reason` text NOT NULL,
	`revision_before` integer NOT NULL,
	`revision_after` integer NOT NULL,
	`payload_key` text NOT NULL,
	`summary` text NOT NULL,
	`created_by` integer,
	`restored_at` text,
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "studio_catalogue_backups_summary_json" CHECK(json_valid("studio_catalogue_backups"."summary"))
);
--> statement-breakpoint
CREATE TABLE `studio_catalogues` (
	`id` integer PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text,
	`updated_at` text,
	CONSTRAINT "studio_catalogues_payload_json" CHECK(json_valid("studio_catalogues"."payload"))
);
--> statement-breakpoint
CREATE TABLE `studio_sales` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` integer NOT NULL,
	`request_hash` text NOT NULL,
	`payment_method` text NOT NULL,
	`payment_reference` text,
	`total_minor` integer NOT NULL,
	`receipt` text NOT NULL,
	`created_at` text,
	`updated_at` text,
	`recorded_by` integer,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recorded_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "studio_sales_receipt_json" CHECK(json_valid("studio_sales"."receipt"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `studio_sales_payment_method_payment_reference_unique` ON `studio_sales` (`payment_method`,`payment_reference`);--> statement-breakpoint
CREATE UNIQUE INDEX `studio_sales_order_id_unique` ON `studio_sales` (`order_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified_at` text,
	`password` text NOT NULL,
	`remember_token` text,
	`created_at` text,
	`updated_at` text,
	`staff_role` text,
	`staff_active` integer DEFAULT false NOT NULL,
	`staff_deactivated_at` text,
	`production_seen_at` text,
	`front_desk_seen_at` text,
	`staff_location` text,
	CONSTRAINT "users_staff_active_bool" CHECK("users"."staff_active" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);