import { applyD1Migrations, env } from 'cloudflare:test';
import { beforeAll, beforeEach } from 'vitest';

beforeAll(async () => { await applyD1Migrations(env.DB, env.TEST_MIGRATIONS); });
beforeEach(async () => {
  // Vitest 4 has no per-test storage rollback. Reset in FK order and seed via helpers.
  const tables = ['operation_runs', 'staff_mail_deliveries', 'staff_password_resets', 'customer_passkey_ceremonies', 'catalogue_stock', 'catalogue_colours', 'catalogue_products', 'catalogue_collections', 'catalogue_revisions',
    'finance_entries', 'finance_bills', 'studio_sales', 'order_attachments', 'order_events', 'order_items', 'orders', 'fitting_attachments', 'customer_measurements',
    'consultations', 'salary_payments', 'salary_events', 'salary_batches', 'passkeys', 'personal_access_tokens', 'customer_auth_events',
    'customer_sign_in_challenges', 'staff_sign_in_challenges', 'staff_recovery_codes', 'staff_two_factor', 'staff_activation_tokens', 'staff_members', 'studio_catalogue_backups', 'size_chart_publications',
    'studio_catalogues', 'rate_limit_counters', 'notification_failures', 'delivery_zones', 'delivery_start_points', 'users', 'customers'];
  await env.DB.batch(tables.map(table => env.DB.prepare(`DELETE FROM ${table}`)));
  await env.DB.prepare('DELETE FROM sqlite_sequence').run();
  await env.DB.prepare('UPDATE order_reference_counters SET last_number=1000').run();
});
