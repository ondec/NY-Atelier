-- M0: translated from the Laravel schema in isolated SQLite; Postgres dump awaits local DB access.

PRAGMA foreign_keys = ON;

CREATE TABLE "users" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "email_verified_at" TEXT,
  "password" TEXT NOT NULL,
  "remember_token" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT,
  "staff_role" TEXT,
  "staff_active" INTEGER NOT NULL DEFAULT 0 CHECK ("staff_active" IN (0, 1)),
  "staff_deactivated_at" TEXT,
  "production_seen_at" TEXT,
  "front_desk_seen_at" TEXT,
  "staff_location" TEXT
);

CREATE UNIQUE INDEX "users_email_unique" ON "users" ("email");

CREATE TABLE "customers" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "name" TEXT NOT NULL,
  "created_at" TEXT,
  "updated_at" TEXT,
  "email" TEXT,
  "phone" TEXT,
  "account_reference" TEXT,
  "phone_e164" TEXT,
  "email_verified_at" TEXT,
  "phone_verified_at" TEXT,
  "first_signed_in_at" TEXT,
  "last_signed_in_at" TEXT,
  "password" TEXT,
  "password_changed_at" TEXT
);

CREATE INDEX "customers_name_id_index" ON "customers" ("name", "id");

CREATE INDEX "customers_phone_e164_index" ON "customers" ("phone_e164");

CREATE UNIQUE INDEX "customers_account_reference_unique" ON "customers" ("account_reference");

CREATE UNIQUE INDEX "customers_email_unique" ON "customers" ("email");

CREATE TABLE "order_items" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "order_id" INTEGER NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "garment_name" TEXT NOT NULL,
  "wearer_name" TEXT,
  "status" TEXT NOT NULL,
  "expected_completion_date" TEXT,
  "completed_at" TEXT,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE TABLE "order_events" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "order_id" INTEGER NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "order_item_id" INTEGER REFERENCES "order_items"("id") ON DELETE SET NULL,
  "title" TEXT NOT NULL,
  "explanation" TEXT,
  "occurred_at" TEXT NOT NULL,
  "client_visible" INTEGER NOT NULL DEFAULT 1 CHECK ("client_visible" IN (0, 1)),
  "created_at" TEXT,
  "updated_at" TEXT,
  "stage_key" TEXT,
  "action_key" TEXT,
  "action_type" TEXT,
  "request_hash" TEXT,
  "notified_at" TEXT,
  "external_channel" TEXT,
  "external_status" TEXT
);

CREATE UNIQUE INDEX "order_events_action_key_unique" ON "order_events" ("action_key");

CREATE TABLE "personal_access_tokens" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "tokenable_type" TEXT NOT NULL,
  "tokenable_id" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "abilities" TEXT CHECK ("abilities" IS NULL OR json_valid("abilities")),
  "last_used_at" TEXT,
  "expires_at" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE INDEX "personal_access_tokens_expires_at_index" ON "personal_access_tokens" ("expires_at");

CREATE UNIQUE INDEX "personal_access_tokens_token_unique" ON "personal_access_tokens" ("token");

CREATE INDEX "personal_access_tokens_tokenable_type_tokenable_id_index" ON "personal_access_tokens" ("tokenable_type", "tokenable_id");

CREATE TABLE "customer_measurements" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "request_id" TEXT NOT NULL,
  "customer_id" INTEGER NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "measured_on" TEXT NOT NULL,
  "values" TEXT NOT NULL CHECK (json_valid("values")),
  "notes" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT,
  "garment_type" TEXT,
  "additional_measurements" TEXT CHECK ("additional_measurements" IS NULL OR json_valid("additional_measurements")),
  "recorded_unit" TEXT NOT NULL DEFAULT 'cm',
  "pieces" TEXT CHECK ("pieces" IS NULL OR json_valid("pieces"))
);

CREATE UNIQUE INDEX "customer_measurements_request_id_unique" ON "customer_measurements" ("request_id");

CREATE INDEX "customer_measurements_customer_id_measured_on_id_index" ON "customer_measurements" ("customer_id", "measured_on", "id");

CREATE TABLE "salary_batches" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "label" TEXT NOT NULL,
  "period_start" TEXT NOT NULL,
  "period_end" TEXT NOT NULL,
  "prepared_by" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "version" INTEGER NOT NULL DEFAULT 1,
  "entries" TEXT NOT NULL CHECK (json_valid("entries")),
  "approved_by" TEXT,
  "approved_at" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE INDEX "salary_batches_created_at_id_index" ON "salary_batches" ("created_at", "id");

CREATE TABLE "salary_events" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "request_id" TEXT NOT NULL,
  "batch_id" TEXT NOT NULL REFERENCES "salary_batches"("id") ON DELETE RESTRICT,
  "action" TEXT NOT NULL,
  "actor" TEXT NOT NULL,
  "note" TEXT,
  "snapshot" TEXT CHECK ("snapshot" IS NULL OR json_valid("snapshot")),
  "created_at" TEXT NOT NULL
);

CREATE UNIQUE INDEX "salary_events_request_id_unique" ON "salary_events" ("request_id");

CREATE TABLE "salary_payments" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "batch_id" TEXT NOT NULL REFERENCES "salary_batches"("id") ON DELETE RESTRICT,
  "entry_id" TEXT NOT NULL,
  "amount_minor" INTEGER NOT NULL,
  "paid_on" TEXT NOT NULL,
  "method" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "recorded_by" TEXT NOT NULL,
  "created_at" TEXT NOT NULL
);

CREATE TABLE "staff_members" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "name" TEXT NOT NULL,
  "job_title" TEXT NOT NULL,
  "salary_eligible" INTEGER NOT NULL DEFAULT 0 CHECK ("salary_eligible" IN (0, 1)),
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "user_id" INTEGER REFERENCES "users"("id") ON DELETE RESTRICT,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE UNIQUE INDEX "staff_members_user_id_unique" ON "staff_members" ("user_id");

CREATE UNIQUE INDEX "staff_members_name_unique" ON "staff_members" ("name");

CREATE TABLE "consultations" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "method" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "preferredDate" TEXT NOT NULL,
  "preferredTime" TEXT NOT NULL,
  "notes" TEXT,
  "status" TEXT NOT NULL,
  "options" TEXT CHECK ("options" IS NULL OR json_valid("options")),
  "confirmedDate" TEXT,
  "confirmedTime" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT,
  "updated_at" TEXT,
  "customer_id" INTEGER REFERENCES "customers"("id") ON DELETE SET NULL,
  "source" TEXT,
  "contact_name" TEXT,
  "contact_email" TEXT,
  "contact_phone" TEXT
);

CREATE TABLE "studio_catalogues" (
  "id" INTEGER PRIMARY KEY NOT NULL,
  "payload" TEXT NOT NULL CHECK (json_valid("payload")),
  "revision" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE TABLE "studio_sales" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "order_id" INTEGER NOT NULL REFERENCES "orders"("id") ON DELETE NO ACTION,
  "request_hash" TEXT NOT NULL,
  "payment_method" TEXT NOT NULL,
  "payment_reference" TEXT,
  "total_minor" INTEGER NOT NULL,
  "receipt" TEXT NOT NULL CHECK (json_valid("receipt")),
  "created_at" TEXT,
  "updated_at" TEXT,
  "recorded_by" INTEGER REFERENCES "users"("id") ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "studio_sales_payment_method_payment_reference_unique" ON "studio_sales" ("payment_method", "payment_reference");

CREATE UNIQUE INDEX "studio_sales_order_id_unique" ON "studio_sales" ("order_id");

CREATE TABLE "staff_activation_tokens" (
  "hash" TEXT PRIMARY KEY NOT NULL,
  "user_id" INTEGER NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "expires_at" TEXT NOT NULL
);

CREATE UNIQUE INDEX "staff_activation_tokens_user_id_unique" ON "staff_activation_tokens" ("user_id");

CREATE TABLE "fitting_attachments" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "measurement_id" INTEGER NOT NULL REFERENCES "customer_measurements"("id") ON DELETE CASCADE,
  "path" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE TABLE "customer_sign_in_challenges" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "channel" TEXT NOT NULL,
  "destination" TEXT NOT NULL,
  "code_hash" TEXT NOT NULL,
  "link_hash" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expires_at" TEXT NOT NULL,
  "consumed_at" TEXT,
  "ip" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT,
  "password_hash" TEXT
);

CREATE INDEX "customer_sign_in_challenges_destination_created_at_index" ON "customer_sign_in_challenges" ("destination", "created_at");

CREATE TABLE "customer_auth_events" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "customer_id" INTEGER REFERENCES "customers"("id") ON DELETE CASCADE,
  "type" TEXT NOT NULL,
  "channel" TEXT,
  "details" TEXT CHECK ("details" IS NULL OR json_valid("details")),
  "ip" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE INDEX "customer_auth_events_customer_id_created_at_index" ON "customer_auth_events" ("customer_id", "created_at");

CREATE TABLE "passkeys" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "user_id" INTEGER NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "credential_id" TEXT NOT NULL,
  "credential" TEXT NOT NULL CHECK (json_valid("credential")),
  "last_used_at" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE UNIQUE INDEX "passkeys_credential_id_unique" ON "passkeys" ("credential_id");

CREATE INDEX "passkeys_user_id_index" ON "passkeys" ("user_id");

CREATE TABLE "studio_catalogue_backups" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "reason" TEXT NOT NULL,
  "revision_before" INTEGER NOT NULL,
  "revision_after" INTEGER NOT NULL,
  "payload_key" TEXT NOT NULL,
  "summary" TEXT NOT NULL CHECK (json_valid("summary")),
  "created_by" INTEGER REFERENCES "users"("id") ON DELETE SET NULL,
  "restored_at" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE TABLE "size_chart_publications" (
  "id" INTEGER PRIMARY KEY NOT NULL,
  "payload" TEXT NOT NULL CHECK (json_valid("payload")),
  "revision" INTEGER NOT NULL,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE TABLE "order_attachments" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "order_id" INTEGER NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "path" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE INDEX "order_attachments_order_id_created_at_index" ON "order_attachments" ("order_id", "created_at");

CREATE TABLE "delivery_zones" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "name" TEXT NOT NULL,
  "min_days" INTEGER NOT NULL,
  "max_days" INTEGER NOT NULL,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "active" INTEGER NOT NULL DEFAULT 1 CHECK ("active" IN (0, 1)),
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE UNIQUE INDEX "delivery_zones_name_unique" ON "delivery_zones" ("name");

CREATE TABLE "delivery_start_points" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "name" TEXT NOT NULL,
  "address" TEXT,
  "latitude" REAL NOT NULL,
  "longitude" REAL NOT NULL,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "active" INTEGER NOT NULL DEFAULT 1 CHECK ("active" IN (0, 1)),
  "created_at" TEXT,
  "updated_at" TEXT
);

CREATE TABLE "orders" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "customer_id" INTEGER NOT NULL REFERENCES "customers"("id") ON DELETE NO ACTION,
  "reference" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "expected_completion_date" TEXT,
  "date_change_explanation" TEXT,
  "fulfilment_method" TEXT,
  "fulfilment_status" TEXT,
  "payment_status" TEXT,
  "client_action" TEXT,
  "completed_at" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT,
  "service_offering" TEXT,
  "consultation_id" TEXT REFERENCES "consultations"("id") ON DELETE SET NULL,
  "measurement_id" INTEGER REFERENCES "customer_measurements"("id") ON DELETE RESTRICT,
  "workflow_stage" TEXT,
  "workflow_version" INTEGER NOT NULL DEFAULT 1,
  "handover_instructions" TEXT,
  "courier_name" TEXT,
  "tracking_reference" TEXT,
  "source" TEXT,
  "delivery_recipient_name" TEXT,
  "delivery_phone" TEXT,
  "delivery_address" TEXT,
  "delivery_area" TEXT,
  "delivery_gps_code" TEXT,
  "delivery_directions" TEXT,
  "delivery_latitude" REAL,
  "delivery_longitude" REAL,
  "specifications" TEXT,
  "assigned_tailor_id" INTEGER REFERENCES "users"("id") ON DELETE SET NULL,
  "assigned_at" TEXT,
  "created_by_id" INTEGER REFERENCES "users"("id") ON DELETE SET NULL,
  "sent_to_production_at" TEXT,
  "sent_to_production_by_id" INTEGER REFERENCES "users"("id") ON DELETE SET NULL,
  "returned_from_production_at" TEXT,
  "production_return_reason" TEXT,
  "original_category" TEXT,
  "assigned_courier_id" INTEGER REFERENCES "users"("id") ON DELETE SET NULL,
  "courier_assigned_at" TEXT,
  "delivery_zone_id" INTEGER REFERENCES "delivery_zones"("id") ON DELETE SET NULL,
  "delivery_due_from" TEXT,
  "delivery_due_by" TEXT,
  "handed_to_front_desk_at" TEXT,
  "store" TEXT,
  "request_id" TEXT
);

CREATE UNIQUE INDEX "orders_request_id_unique" ON "orders" ("request_id");

CREATE UNIQUE INDEX "orders_reference_unique" ON "orders" ("reference");

CREATE UNIQUE INDEX "orders_consultation_id_unique" ON "orders" ("consultation_id");

CREATE INDEX "orders_category_sent_to_production_at_index" ON "orders" ("category", "sent_to_production_at");

-- Catalogue split and exact global security counters (Benjamin, 29 November 2026).
CREATE TABLE catalogue_products (
 id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, price_minor INTEGER NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)), sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE catalogue_colours (
 id TEXT PRIMARY KEY NOT NULL, product_id TEXT NOT NULL REFERENCES catalogue_products(id) ON DELETE CASCADE,
 colour TEXT NOT NULL, fabric TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL CHECK(json_valid(payload))
);
CREATE UNIQUE INDEX catalogue_colours_product_colour_fabric ON catalogue_colours(product_id,colour,fabric);
CREATE TABLE catalogue_stock (
 id TEXT PRIMARY KEY NOT NULL, product_id TEXT NOT NULL REFERENCES catalogue_products(id) ON DELETE CASCADE,
 colour_id TEXT NOT NULL REFERENCES catalogue_colours(id) ON DELETE CASCADE,
 size TEXT NOT NULL, sku TEXT NOT NULL, quantity INTEGER NOT NULL DEFAULT 0 CHECK(quantity>=0),
 stock_verified INTEGER NOT NULL DEFAULT 1 CHECK(stock_verified IN (0,1)),
 reorder_at INTEGER NOT NULL DEFAULT 0, location TEXT, version INTEGER NOT NULL DEFAULT 1,
 sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX catalogue_stock_product_index ON catalogue_stock(product_id);
CREATE TABLE catalogue_collections (
 id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)), sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE catalogue_revisions (
 id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, revision INTEGER NOT NULL,
 created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, payload_key TEXT
);
CREATE UNIQUE INDEX catalogue_revisions_revision_unique ON catalogue_revisions(revision);
CREATE TABLE rate_limit_counters (key TEXT PRIMARY KEY NOT NULL,hits INTEGER NOT NULL,expires_at TEXT NOT NULL);
CREATE INDEX rate_limit_counters_expiry_index ON rate_limit_counters(expires_at);
