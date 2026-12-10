// Translated from all current Laravel migrations; column names and IDs remain unchanged.
import { sql } from 'drizzle-orm';
import { check, index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const operationRuns=sqliteTable('operation_runs',{
 key:text('key').primaryKey().notNull(),nonce:text('nonce').notNull(),state:text('state',{enum:['running','complete','failed']}).notNull(),expires_at:text('expires_at').notNull(),created_at:text('created_at').notNull(),completed_at:text('completed_at'),
});

export const orderReferenceCounters = sqliteTable('order_reference_counters', {
  prefix: text('prefix').primaryKey().notNull(),
  last_number: integer('last_number').notNull().default(1000),
}, (t) => [
  check('order_reference_counters_last_number_check', sql`${t.last_number} >= 1000`),
]);

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  email_verified_at: text('email_verified_at'),
  password: text('password').notNull(),
  remember_token: text('remember_token'),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
  staff_role: text('staff_role'),
  staff_active: integer('staff_active', { mode: 'boolean' }).notNull().default(false),
  staff_deactivated_at: text('staff_deactivated_at'),
  production_seen_at: text('production_seen_at'),
  front_desk_seen_at: text('front_desk_seen_at'),
  staff_location: text('staff_location'),
  staff_auth_version: integer('staff_auth_version').notNull().default(0),
  staff_mutation_nonce: text('staff_mutation_nonce'),
}, (t) => [
  check('users_staff_active_bool', sql`${t.staff_active} IN (0, 1)`),
  uniqueIndex('users_email_unique').on(t.email),
]);

export const customers = sqliteTable('customers', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  name: text('name').notNull(),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
  email: text('email'),
  phone: text('phone'),
  account_reference: text('account_reference'),
  phone_e164: text('phone_e164'),
  email_verified_at: text('email_verified_at'),
  phone_verified_at: text('phone_verified_at'),
  first_signed_in_at: text('first_signed_in_at'),
  last_signed_in_at: text('last_signed_in_at'),
  password: text('password'),
  password_changed_at: text('password_changed_at'),
}, (t) => [
  index('customers_name_id_index').on(t.name, t.id),
  index('customers_phone_e164_index').on(t.phone_e164),
  uniqueIndex('customers_account_reference_unique').on(t.account_reference),
  uniqueIndex('customers_email_unique').on(t.email),
]);

export const orderItems = sqliteTable('order_items', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  order_id: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  garment_name: text('garment_name').notNull(),
  wearer_name: text('wearer_name'),
  status: text('status').notNull(),
  expected_completion_date: text('expected_completion_date'),
  completed_at: text('completed_at'),
  sort_order: integer('sort_order').notNull().default(0),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
});

export const orderEvents = sqliteTable('order_events', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  order_id: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  order_item_id: integer('order_item_id').references(() => orderItems.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  explanation: text('explanation'),
  occurred_at: text('occurred_at').notNull(),
  client_visible: integer('client_visible', { mode: 'boolean' }).notNull().default(true),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
  stage_key: text('stage_key'),
  action_key: text('action_key'),
  action_type: text('action_type'),
  request_hash: text('request_hash'),
  notified_at: text('notified_at'),
  external_channel: text('external_channel'),
  external_status: text('external_status'),
  // Worker only: set once the queue consumer has handed the customer update to email or SMS.
  external_delivered_at: text('external_delivered_at'),
}, (t) => [
  check('order_events_client_visible_bool', sql`${t.client_visible} IN (0, 1)`),
  uniqueIndex('order_events_action_key_unique').on(t.action_key),
]);

export const personalAccessTokens = sqliteTable('personal_access_tokens', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  tokenable_type: text('tokenable_type').notNull(),
  tokenable_id: integer('tokenable_id').notNull(),
  name: text('name').notNull(),
  token: text('token').notNull(),
  abilities: text('abilities', { mode: 'json' }),
  last_used_at: text('last_used_at'),
  expires_at: text('expires_at'),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
}, (t) => [
  check('personal_access_tokens_abilities_json', sql`${t.abilities} IS NULL OR json_valid(${t.abilities})`),
  index('personal_access_tokens_expires_at_index').on(t.expires_at),
  uniqueIndex('personal_access_tokens_token_unique').on(t.token),
  index('personal_access_tokens_tokenable_type_tokenable_id_index').on(t.tokenable_type, t.tokenable_id),
]);

export const customerMeasurements = sqliteTable('customer_measurements', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  request_id: text('request_id').notNull(),
  customer_id: integer('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  measured_on: text('measured_on').notNull(),
  values: text('values', { mode: 'json' }).notNull(),
  notes: text('notes'),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
  garment_type: text('garment_type'),
  additional_measurements: text('additional_measurements', { mode: 'json' }),
  recorded_unit: text('recorded_unit').notNull().default("cm"),
  pieces: text('pieces', { mode: 'json' }),
  // Worker-only: ties a fitting's attachment rows to the exact insert that created it, in one D1 batch.
  create_nonce: text('create_nonce'),
}, (t) => [
  check('customer_measurements_values_json', sql`json_valid(${t.values})`),
  check('customer_measurements_additional_measurements_json', sql`${t.additional_measurements} IS NULL OR json_valid(${t.additional_measurements})`),
  check('customer_measurements_pieces_json', sql`${t.pieces} IS NULL OR json_valid(${t.pieces})`),
  uniqueIndex('customer_measurements_request_id_unique').on(t.request_id),
  index('customer_measurements_customer_id_measured_on_id_index').on(t.customer_id, t.measured_on, t.id),
]);

export const salaryBatches = sqliteTable('salary_batches', {
  id: text('id').primaryKey().notNull(),
  update_nonce: text('update_nonce'),
  label: text('label').notNull(),
  period_start: text('period_start').notNull(),
  period_end: text('period_end').notNull(),
  prepared_by: text('prepared_by').notNull(),
  status: text('status').notNull().default("draft"),
  version: integer('version').notNull().default(1),
  entries: text('entries', { mode: 'json' }).notNull(),
  approved_by: text('approved_by'),
  approved_at: text('approved_at'),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
}, (t) => [
  check('salary_batches_entries_json', sql`json_valid(${t.entries})`),
  index('salary_batches_created_at_id_index').on(t.created_at, t.id),
]);

export const salaryEvents = sqliteTable('salary_events', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  request_id: text('request_id').notNull(),
  batch_id: text('batch_id').notNull().references(() => salaryBatches.id, { onDelete: 'restrict' }),
  action: text('action').notNull(),
  actor: text('actor').notNull(),
  note: text('note'),
  snapshot: text('snapshot', { mode: 'json' }),
  created_at: text('created_at').notNull(),
}, (t) => [
  check('salary_events_snapshot_json', sql`${t.snapshot} IS NULL OR json_valid(${t.snapshot})`),
  uniqueIndex('salary_events_request_id_unique').on(t.request_id),
]);

export const salaryPayments = sqliteTable('salary_payments', {
  id: text('id').primaryKey().notNull(),
  batch_id: text('batch_id').notNull().references(() => salaryBatches.id, { onDelete: 'restrict' }),
  entry_id: text('entry_id').notNull(),
  amount_minor: integer('amount_minor').notNull(),
  paid_on: text('paid_on').notNull(),
  method: text('method').notNull(),
  reference: text('reference').notNull(),
  recorded_by: text('recorded_by').notNull(),
  created_at: text('created_at').notNull(),
});

export const staffMembers = sqliteTable('staff_members', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  name: text('name').notNull(),
  job_title: text('job_title').notNull(),
  salary_eligible: integer('salary_eligible', { mode: 'boolean' }).notNull().default(false),
  sort_order: integer('sort_order').notNull().default(0),
  user_id: integer('user_id').references(() => users.id, { onDelete: 'restrict' }),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
}, (t) => [
  check('staff_members_salary_eligible_bool', sql`${t.salary_eligible} IN (0, 1)`),
  uniqueIndex('staff_members_user_id_unique').on(t.user_id),
  uniqueIndex('staff_members_name_unique').on(t.name),
]);

export const consultations = sqliteTable('consultations', {
  id: text('id').primaryKey().notNull(),
  update_nonce: text('update_nonce'),
  method: text('method').notNull(),
  purpose: text('purpose').notNull(),
  preferredDate: text('preferredDate').notNull(),
  preferredTime: text('preferredTime').notNull(),
  notes: text('notes'),
  status: text('status').notNull(),
  options: text('options', { mode: 'json' }),
  confirmedDate: text('confirmedDate'),
  confirmedTime: text('confirmedTime'),
  version: integer('version').notNull().default(1),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
  customer_id: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  source: text('source'),
  contact_name: text('contact_name'),
  contact_email: text('contact_email'),
  contact_phone: text('contact_phone'),
}, (t) => [
  check('consultations_options_json', sql`${t.options} IS NULL OR json_valid(${t.options})`),
]);

export const studioCatalogues = sqliteTable('studio_catalogues', {
  id: integer('id').primaryKey().notNull(),
  payload: text('payload', { mode: 'json' }).notNull(),
  revision: integer('revision').notNull().default(1),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
  // M8: set by each catalogue write so the rest of its D1 batch runs only if that write won (no row locks in D1).
  update_nonce: text('update_nonce'),
}, (t) => [
  check('studio_catalogues_payload_json', sql`json_valid(${t.payload})`),
]);

export const studioSales = sqliteTable('studio_sales', {
  id: text('id').primaryKey().notNull(),
  order_id: integer('order_id').notNull().references(() => orders.id, { onDelete: 'no action' }),
  request_hash: text('request_hash').notNull(),
  payment_method: text('payment_method').notNull(),
  payment_reference: text('payment_reference'),
  total_minor: integer('total_minor').notNull(),
  receipt: text('receipt', { mode: 'json' }).notNull(),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
  recorded_by: integer('recorded_by').references(() => users.id, { onDelete: 'restrict' }),
}, (t) => [
  check('studio_sales_receipt_json', sql`json_valid(${t.receipt})`),
  uniqueIndex('studio_sales_payment_method_payment_reference_unique').on(t.payment_method, t.payment_reference),
  uniqueIndex('studio_sales_order_id_unique').on(t.order_id),
]);

export const staffActivationTokens = sqliteTable('staff_activation_tokens', {
  hash: text('hash').primaryKey().notNull(),
  user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expires_at: text('expires_at').notNull(),
}, (t) => [
  uniqueIndex('staff_activation_tokens_user_id_unique').on(t.user_id),
]);

export const fittingAttachments = sqliteTable('fitting_attachments', {
  id: text('id').primaryKey().notNull(),
  measurement_id: integer('measurement_id').notNull().references(() => customerMeasurements.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
  name: text('name').notNull(),
  mime_type: text('mime_type').notNull(),
  size: integer('size').notNull(),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
});

// Worker replacement for the excluded Laravel password broker infrastructure.
export const staffPasswordResets = sqliteTable('staff_password_resets', {
  user_id: integer('user_id').primaryKey().references(()=>users.id,{onDelete:'cascade'}),
  hash: text('hash').notNull(),
  created_at: text('created_at').notNull(),
  expires_at: text('expires_at').notNull(),
});
export const staffMailDeliveries = sqliteTable('staff_mail_deliveries', {
  id: text('id').primaryKey().notNull(),
  user_id: integer('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),
  kind: text('kind',{enum:['invitation','password-reset']}).notNull(),
  token_hash: text('token_hash').notNull(),
  payload: text('payload').notNull(),
  destination: text('destination',{enum:['office','studio']}).notNull().default('office'),
  expires_at: text('expires_at').notNull(),
},t=>[index('staff_mail_deliveries_expires_at_index').on(t.expires_at)]);

export const customerSignInChallenges = sqliteTable('customer_sign_in_challenges', {
  id: text('id').primaryKey().notNull(),
  channel: text('channel').notNull(),
  destination: text('destination').notNull(),
  code_hash: text('code_hash').notNull(),
  link_hash: text('link_hash'),
  attempts: integer('attempts').notNull().default(0),
  expires_at: text('expires_at').notNull(),
  consumed_at: text('consumed_at'),
  ip: text('ip'),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
  password_hash: text('password_hash'),
  delivery_payload: text('delivery_payload'), // AES-GCM encrypted, expires with the challenge.
  verification_nonce: text('verification_nonce'),
}, (t) => [
  index('customer_sign_in_challenges_destination_created_at_index').on(t.destination, t.created_at),
]);

export const customerAuthEvents = sqliteTable('customer_auth_events', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  customer_id: integer('customer_id').references(() => customers.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  channel: text('channel'),
  details: text('details', { mode: 'json' }),
  ip: text('ip'),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
}, (t) => [
  check('customer_auth_events_details_json', sql`${t.details} IS NULL OR json_valid(${t.details})`),
  index('customer_auth_events_customer_id_created_at_index').on(t.customer_id, t.created_at),
]);

export const passkeys = sqliteTable('passkeys', {
  version: integer('version').notNull().default(1),
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  user_id: integer('user_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  credential_id: text('credential_id').notNull(),
  credential: text('credential', { mode: 'json' }).notNull(),
  last_used_at: text('last_used_at'),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
}, (t) => [
  check('passkeys_credential_json', sql`json_valid(${t.credential})`),
  uniqueIndex('passkeys_credential_id_unique').on(t.credential_id),
  index('passkeys_user_id_index').on(t.user_id),
]);

export const studioCatalogueBackups = sqliteTable('studio_catalogue_backups', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  reason: text('reason').notNull(),
  revision_before: integer('revision_before').notNull(),
  revision_after: integer('revision_after').notNull(),
  payload_key: text('payload_key').notNull(),
  summary: text('summary', { mode: 'json' }).notNull(),
  created_by: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  restored_at: text('restored_at'),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
}, (t) => [
  check('studio_catalogue_backups_summary_json', sql`json_valid(${t.summary})`),
]);

export const sizeChartPublications = sqliteTable('size_chart_publications', {
  id: integer('id').primaryKey().notNull(),
  payload: text('payload', { mode: 'json' }).notNull(),
  revision: integer('revision').notNull(),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
}, (t) => [
  check('size_chart_publications_payload_json', sql`json_valid(${t.payload})`),
]);

export const orderAttachments = sqliteTable('order_attachments', {
  id: text('id').primaryKey().notNull(),
  order_id: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
  name: text('name').notNull(),
  mime_type: text('mime_type').notNull(),
  size: integer('size').notNull(),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
}, (t) => [
  index('order_attachments_order_id_created_at_index').on(t.order_id, t.created_at),
]);

export const deliveryZones = sqliteTable('delivery_zones', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  name: text('name').notNull(),
  min_days: integer('min_days').notNull(),
  max_days: integer('max_days').notNull(),
  sort_order: integer('sort_order').notNull().default(0),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
}, (t) => [
  check('delivery_zones_active_bool', sql`${t.active} IN (0, 1)`),
  uniqueIndex('delivery_zones_name_unique').on(t.name),
]);

export const deliveryStartPoints = sqliteTable('delivery_start_points', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  name: text('name').notNull(),
  address: text('address'),
  latitude: real('latitude').notNull(),
  longitude: real('longitude').notNull(),
  sort_order: integer('sort_order').notNull().default(0),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
}, (t) => [
  check('delivery_start_points_active_bool', sql`${t.active} IN (0, 1)`),
]);

export const orders = sqliteTable('orders', {
  id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
  customer_id: integer('customer_id').notNull().references(() => customers.id, { onDelete: 'no action' }),
  reference: text('reference').notNull(),
  category: text('category').notNull(),
  status: text('status').notNull(),
  expected_completion_date: text('expected_completion_date'),
  date_change_explanation: text('date_change_explanation'),
  fulfilment_method: text('fulfilment_method'),
  fulfilment_status: text('fulfilment_status'),
  payment_status: text('payment_status'),
  client_action: text('client_action'),
  completed_at: text('completed_at'),
  created_at: text('created_at'),
  updated_at: text('updated_at'),
  service_offering: text('service_offering'),
  consultation_id: text('consultation_id').references(() => consultations.id, { onDelete: 'set null' }),
  measurement_id: integer('measurement_id').references(() => customerMeasurements.id, { onDelete: 'restrict' }),
  workflow_stage: text('workflow_stage'),
  workflow_version: integer('workflow_version').notNull().default(1),
  handover_instructions: text('handover_instructions'),
  courier_name: text('courier_name'),
  tracking_reference: text('tracking_reference'),
  source: text('source'),
  delivery_recipient_name: text('delivery_recipient_name'),
  delivery_phone: text('delivery_phone'),
  delivery_address: text('delivery_address'),
  delivery_area: text('delivery_area'),
  delivery_gps_code: text('delivery_gps_code'),
  delivery_directions: text('delivery_directions'),
  delivery_latitude: real('delivery_latitude'),
  delivery_longitude: real('delivery_longitude'),
  specifications: text('specifications'),
  assigned_tailor_id: integer('assigned_tailor_id').references(() => users.id, { onDelete: 'set null' }),
  assigned_at: text('assigned_at'),
  created_by_id: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
  sent_to_production_at: text('sent_to_production_at'),
  sent_to_production_by_id: integer('sent_to_production_by_id').references(() => users.id, { onDelete: 'set null' }),
  returned_from_production_at: text('returned_from_production_at'),
  production_return_reason: text('production_return_reason'),
  original_category: text('original_category'),
  assigned_courier_id: integer('assigned_courier_id').references(() => users.id, { onDelete: 'set null' }),
  courier_assigned_at: text('courier_assigned_at'),
  delivery_zone_id: integer('delivery_zone_id').references(() => deliveryZones.id, { onDelete: 'set null' }),
  delivery_due_from: text('delivery_due_from'),
  delivery_due_by: text('delivery_due_by'),
  handed_to_front_desk_at: text('handed_to_front_desk_at'),
  store: text('store'),
  request_id: text('request_id'),
  // Worker only: ties the statements of one D1 batch to the order row that batch created or updated.
  update_nonce: text('update_nonce'),
}, (t) => [
  uniqueIndex('orders_request_id_unique').on(t.request_id),
  uniqueIndex('orders_reference_unique').on(t.reference),
  uniqueIndex('orders_consultation_id_unique').on(t.consultation_id),
  index('orders_category_sent_to_production_at_index').on(t.category, t.sent_to_production_at),
]);
// Catalogue payload contains only singleton settings; products, visuals, stock and collections
// are reconstructed from the rows below by M8. Full backup snapshots belong in R2.
export const catalogueProducts = sqliteTable('catalogue_products', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  price_minor: integer('price_minor').notNull(),
  offer_price_minor: integer('offer_price_minor'),
  payload: text('payload', { mode: 'json' }).notNull(),
  sort_order: integer('sort_order').notNull().default(0),
}, t => [check('catalogue_products_payload_json', sql`json_valid(${t.payload})`)]);

export const catalogueColours = sqliteTable('catalogue_colours', {
  id: text('id').primaryKey(), // Original inventory.visuals tuple key.
  product_id: text('product_id').notNull().references(() => catalogueProducts.id, { onDelete: 'cascade' }),
  colour: text('colour').notNull(),
  fabric: text('fabric').notNull().default(''),
  payload: text('payload', { mode: 'json' }).notNull(),
  // M8: 1 when the key is in inventory.visuals; 0 for a colour row that exists only for its variants.
  listed: integer('listed', { mode: 'boolean' }).notNull().default(true),
  sort_order: integer('sort_order').notNull().default(0),
}, t => [
  uniqueIndex('catalogue_colours_product_colour_fabric').on(t.product_id, t.colour, t.fabric),
  check('catalogue_colours_payload_json', sql`json_valid(${t.payload})`),
]);

export const catalogueStock = sqliteTable('catalogue_stock', {
  id: text('id').primaryKey(), // Existing variant ID, including imported WordPress IDs.
  product_id: text('product_id').notNull().references(() => catalogueProducts.id, { onDelete: 'cascade' }),
  colour_id: text('colour_id').notNull().references(() => catalogueColours.id, { onDelete: 'cascade' }),
  size: text('size').notNull(),
  sku: text('sku').notNull(),
  quantity: integer('quantity').notNull().default(0),
  stock_verified: integer('stock_verified', { mode: 'boolean' }).notNull().default(true),
  reorder_at: integer('reorder_at').notNull().default(0),
  location: text('location'),
  version: integer('version').notNull().default(1),
  sort_order: integer('sort_order').notNull().default(0),
  // M8: the variant exactly as NY Office saved it; quantity is always read from the column.
  payload: text('payload', { mode: 'json' }),
}, t => [
  index('catalogue_stock_product_index').on(t.product_id),
  check('catalogue_stock_quantity_nonnegative', sql`${t.quantity} >= 0`),
  check('catalogue_stock_verified_bool', sql`${t.stock_verified} IN (0, 1)`),
]);

export const catalogueCollections = sqliteTable('catalogue_collections', {
  id: text('id').primaryKey(),
  payload: text('payload', { mode: 'json' }).notNull(),
  sort_order: integer('sort_order').notNull().default(0),
}, t => [check('catalogue_collections_payload_json', sql`json_valid(${t.payload})`)]);

// M8: inventory.movements (stock history), in the order they were recorded.
export const catalogueMovements = sqliteTable('catalogue_movements', {
  seq: integer('seq').primaryKey({ autoIncrement: true }),
  payload: text('payload', { mode: 'json' }).notNull(),
}, t => [check('catalogue_movements_payload_json', sql`json_valid(${t.payload})`)]);

export const catalogueRevisions = sqliteTable('catalogue_revisions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  revision: integer('revision').notNull(),
  created_at: text('created_at').notNull(),
  created_by: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  payload_key: text('payload_key'), // Optional full revision or movement history in R2.
}, t => [uniqueIndex('catalogue_revisions_revision_unique').on(t.revision)]);

export const rateLimitCounters = sqliteTable('rate_limit_counters', {
  key: text('key').primaryKey(), // SHA-256 of the limiter key; no email, IP or token stored.
  hits: integer('hits').notNull(),
  expires_at: text('expires_at').notNull(),
}, t => [index('rate_limit_counters_expiry_index').on(t.expires_at)]);

// Opaque references only; failures survive appointment deletion for staff investigation.
export const notificationFailures = sqliteTable('notification_failures', {
  job_type: text('job_type'),
  reference_id: text('reference_id'),
  id: text('id').primaryKey(),
  consultation_id: text('consultation_id'),
  version: integer('version'),
  kind: text('kind', { enum: ['confirmed', 'options'] }),
  failed_at: text('failed_at').notNull(),
  alerted_at: text('alerted_at'),
}, t => [index('notification_failures_alert_index').on(t.alerted_at, t.failed_at)]);

export const customerPasskeyCeremonies = sqliteTable('customer_passkey_ceremonies', {
  id: text('id').primaryKey(),
  purpose: text('purpose').notNull(),
  options: text('options', { mode: 'json' }).notNull(),
  expires_at: text('expires_at').notNull(),
}, t => [check('customer_ceremonies_options_json', sql`json_valid(${t.options})`), index('customer_ceremonies_expiry').on(t.expires_at)]);

// Staff two-step sign-in (authenticator app, RFC 6238). The secret is sealed with AES-GCM under a key
// derived from APP_KEY; recovery codes and sign-in challenges are stored only as hashes.
export const staffTwoFactor=sqliteTable('staff_two_factor',{
 user_id:integer('user_id').primaryKey().notNull().references(()=>users.id,{onDelete:'cascade'}),
 secret:text('secret').notNull(),confirmed_at:text('confirmed_at'),last_step:integer('last_step').notNull().default(0),
 created_at:text('created_at').notNull(),updated_at:text('updated_at').notNull(),
});
export const staffRecoveryCodes=sqliteTable('staff_recovery_codes',{
 id:integer('id').primaryKey({autoIncrement:true}).notNull(),
 user_id:integer('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),
 hash:text('hash').notNull(),used_at:text('used_at'),
},(t)=>[uniqueIndex('staff_recovery_codes_hash_unique').on(t.hash),index('staff_recovery_codes_user_id_index').on(t.user_id)]);
export const staffSignInChallenges=sqliteTable('staff_sign_in_challenges',{
 hash:text('hash').primaryKey().notNull(),
 user_id:integer('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),
 auth_version:integer('auth_version').notNull(),attempts:integer('attempts').notNull().default(0),expires_at:text('expires_at').notNull(),
},(t)=>[index('staff_sign_in_challenges_user_id_index').on(t.user_id)]);

// Finance ledger (2026-12): bills and expenses, other income and payments on custom and alteration orders.
// Till sales (studio_sales) and tailor pay (salary_payments) stay in their own tables and join the ledger in queries.
export const financeBills = sqliteTable('finance_bills', {
  id: text('id').primaryKey().notNull(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  payee: text('payee'),
  amount_minor: integer('amount_minor').notNull(),
  frequency: text('frequency').notNull(),
  next_due_on: text('next_due_on').notNull(),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  note: text('note'),
  version: integer('version').notNull().default(1),
  created_by: text('created_by').notNull(),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
}, (t) => [
  check('finance_bills_frequency_check', sql`${t.frequency} IN ('weekly','monthly','quarterly','yearly')`),
  check('finance_bills_amount_check', sql`${t.amount_minor} > 0`),
  index('finance_bills_next_due_on_index').on(t.active, t.next_due_on),
]);

export const financeEntries = sqliteTable('finance_entries', {
  id: text('id').primaryKey().notNull(),
  request_id: text('request_id').notNull(),
  direction: text('direction').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  counterparty: text('counterparty'),
  amount_minor: integer('amount_minor').notNull(),
  occurred_on: text('occurred_on').notNull(),
  method: text('method').notNull(),
  reference: text('reference'),
  note: text('note'),
  order_id: integer('order_id').references(() => orders.id, { onDelete: 'restrict' }),
  bill_id: text('bill_id').references(() => financeBills.id, { onDelete: 'restrict' }),
  bill_due_on: text('bill_due_on'),
  recorded_by: text('recorded_by').notNull(),
  recorded_by_user_id: integer('recorded_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  voided_at: text('voided_at'),
  voided_by: text('voided_by'),
  void_reason: text('void_reason'),
  version: integer('version').notNull().default(1),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
}, (t) => [
  check('finance_entries_direction_check', sql`${t.direction} IN ('in','out')`),
  check('finance_entries_amount_check', sql`${t.amount_minor} > 0`),
  uniqueIndex('finance_entries_request_id_unique').on(t.request_id),
  uniqueIndex('finance_entries_bill_period_unique').on(t.bill_id, t.bill_due_on).where(sql`${t.bill_id} IS NOT NULL AND ${t.voided_at} IS NULL`),
  index('finance_entries_occurred_on_index').on(t.occurred_on, t.id),
  index('finance_entries_order_id_index').on(t.order_id),
]);
