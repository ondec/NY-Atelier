import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
const require = createRequire(new URL('../../apps/edge-api/package.json', import.meta.url));
let m, temp;
before(async () => {
    temp = await mkdtemp(join(tmpdir(), 'ny-m13-test-'));
    await require('esbuild').build({ entryPoints: [fileURLToPath(new URL('./logic.ts', import.meta.url))], outfile: join(temp, 'logic.mjs'), bundle: true, platform: 'node', format: 'esm', logLevel: 'silent' });
    m = await import(pathToFileURL(join(temp, 'logic.mjs')));
});
after(async () => {
    if (temp) {
        await rm(temp, { recursive: true, force: true });
    }
});
const when = '2026-11-30T10:00:00.000Z';
function source() {
    const tables = Object.fromEntries(m.SOURCE_TABLES.map(t => [t, []]));
    return { version: 1, capturedAt: when, columns: m.defaultSourceColumns(), tables };
}
function customer(id, reference) {
    return { id, name: 'Synthetic customer', account_reference: reference };
}
function order(id, customer_id, reference) {
    return { id, customer_id, reference, category: 'bespoke', status: 'new', created_at: '2026-11-29 19:10:00' };
}
function catalogue() {
    return { inventory: { products: [{ id: 'p', name: 'Synthetic product', price: 19.95 }], variants: [{ id: 'v', productId: 'p', colour: 'Navy', size: 'M', sku: 'SYNTHETIC', quantity: 3, reorderAt: 2, stockVerified: false }], visuals: { '["p","navy",""]': { gallery: [] }, '["missing","navy",""]': { gallery: [] } }, movements: [{ id: 'count' }] }, collections: [{ id: 'a' }, { id: 'a' }], heroes: { website: { use: 'default' } } };
}
test('timestamps use the shared UTC parser across host timezones; dates and time strings stay unchanged', () => {
    const row = m.convertRow('consultations', { id: crypto.randomUUID(), method: 'in_person', purpose: 'Synthetic', preferredDate: '2026-11-30', preferredTime: '10:30', status: 'new', created_at: '2026-11-29 19:10:00.123456', updated_at: '2026-11-29T21:10:00.123+02:00' });
    assert.equal(row.created_at, '2026-11-29T19:10:00.123Z');
    assert.equal(row.updated_at, row.created_at);
    assert.equal(row.preferredDate, '2026-11-30');
    assert.equal(row.preferredTime, '10:30');
    assert.equal(row.update_nonce, null);
});
test('invalid timestamps, impossible dates, unsafe integers, fractional money and invalid booleans fail closed', () => {
    for (const row of [{ id: 1, created_at: 'yesterday' }, { id: Number.MAX_SAFE_INTEGER + 1 }, { id: 1, created_at: '2026-02-30 12:00:00' }]) {
        assert.throws(() => m.convertRow('customers', { name: 'Synthetic', ...row }));
    }
    assert.throws(() => m.convertRow('salary_payments', { id: crypto.randomUUID(), amount_minor: '1.2' }));
    assert.throws(() => m.convertRow('users', { id: 1, staff_active: 'yes' }));
    assert.throws(() => m.convertRow('customers', { id: 1, name: 'Synthetic\0name' }));
    assert.throws(() => m.convertRow('salary_batches', { id: crypto.randomUUID(), period_start: '2026-02-30' }));
});
test('JSON is validated/canonicalized, booleans become integers and money stays exact minor units', () => {
    const row = m.convertRow('salary_payments', { id: crypto.randomUUID(), batch_id: crypto.randomUUID(), entry_id: 'e', amount_minor: '123456789', paid_on: '2026-11-30', method: 'bank', reference: 'synthetic', recorded_by: 'Synthetic', created_at: when });
    assert.equal(row.amount_minor, 123456789);
    assert.equal(m.convertRow('delivery_zones', { id: 1, name: 'Synthetic', min_days: 1, max_days: 2, active: true }).active, 1);
    assert.equal(m.convertRow('customer_measurements', { id: 1, customer_id: 1, request_id: crypto.randomUUID(), measured_on: '2026-11-30', values: {} }).values, '{}');
    assert.throws(() => m.convertRow('customer_measurements', { values: 'bad JSON' }));
    assert.throws(() => m.convertRow('customer_measurements', { id: 1, customer_id: 1, request_id: crypto.randomUUID(), measured_on: '2026-11-30', values: { synthetic_id: Number.MAX_SAFE_INTEGER + 1 } }));
});
test('unknown source columns and missing source tables are refused instead of silently losing data', () => {
    assert.throws(() => m.convertRow('customers', { id: 1, name: 'Synthetic', unmapped_column: 'value' }));
    const s = source();
    delete s.tables.orders;
    assert.throws(() => m.prepareMigration(s));
});
test('Worker nonce fields are NULL and Worker version defaults are initialized without changing source IDs', () => {
    const s = source();
    s.tables.users = [{ id: 9, name: 'Synthetic', email: 'staff@example.test', password: '!' }];
    s.tables.customers = [customer(2, 'SYNTHETIC-2')];
    s.tables.passkeys = [{ id: 3, user_id: 2, name: 'Synthetic', credential_id: crypto.randomUUID(), credential: {} }];
    const b = m.prepareMigration(s);
    assert.equal(b.d1.users[0].staff_mutation_nonce, null);
    assert.equal(b.d1.users[0].staff_auth_version, 0);
    assert.equal(b.d1.passkeys[0].version, 1);
    assert.equal(b.d1.passkeys[0].id, 3);
});
test('M8 split preserves stock payload, visuals/listing/order, orphan data, collection IDs and movement order', async () => {
    const s = source(), cat = catalogue();
    s.tables.studio_catalogues = [{ id: 1, payload: cat, revision: 7, created_at: when, updated_at: when }];
    const b = m.prepareMigration(s);
    assert.equal(b.d1.catalogue_stock[0].stock_verified, 0);
    assert.equal(JSON.parse(b.d1.catalogue_stock[0].payload).sku, 'SYNTHETIC');
    assert.equal(b.d1.catalogue_colours[0].listed, 1);
    assert.deepEqual(b.d1.catalogue_collections.map(r => r.id), ['a', '#1']);
    assert.deepEqual(await m.joinCatalogue(b.d1), cat);
    const current = structuredClone(b.d1);
    current.catalogue_stock[0].quantity = 1;
    assert.equal((await m.joinCatalogue(current)).inventory.variants[0].quantity, 1);
});
test('variants with no listed visual create unlisted colours and preserve quantity on roundtrip', async () => {
    const s = source(), cat = catalogue();
    delete cat.inventory.visuals;
    s.tables.studio_catalogues = [{ id: 1, payload: cat, revision: 1 }];
    const b = m.prepareMigration(s);
    assert.equal(b.d1.catalogue_colours[0].listed, 0);
    assert.deepEqual(await m.joinCatalogue(b.d1), cat);
});
test('full catalogue backup payloads become deterministic R2 keys while original IDs and metadata survive', () => {
    const s = source();
    s.tables.studio_catalogue_backups = [{ id: 12, reason: 'wordpress-import', revision_before: 1, revision_after: 2, payload: catalogue(), summary: {}, created_at: when }];
    const b = m.prepareMigration(s), row = b.d1.studio_catalogue_backups[0];
    assert.equal(row.id, 12);
    assert.match(row.payload_key, /^catalogue-backups\/migration-/);
    assert.deepEqual(JSON.parse(b.objects[row.payload_key]), catalogue());
    assert.equal(row.payload, undefined);
    assert.equal(m.prepareMigration(s).d1.studio_catalogue_backups[0].payload_key, row.payload_key);
});
test('production exclusion follows foreign keys, polymorphic tokens, challenge destinations and payroll order references', () => {
    const s = source();
    s.tables.customers = [customer(1, 'LOADTEST-000001'), customer(2, 'REAL-2')];
    s.tables.customers[0].email = 'loadtest1@example.test';
    s.tables.orders = [order(1, 1, 'TEST-1'), order(2, 2, 'REAL-2')];
    s.tables.order_items = [{ id: 1, order_id: 1, garment_name: 'Synthetic', status: 'new' }];
    s.tables.order_events = [{ id: 1, order_id: 1, title: 'Synthetic', occurred_at: when }];
    s.tables.order_attachments = [{ id: crypto.randomUUID(), order_id: 1, path: 'synthetic', name: 'synthetic', mime_type: 'image/png', size: 1 }];
    s.tables.customer_measurements = [{ id: 1, customer_id: 1, request_id: crypto.randomUUID(), measured_on: '2026-11-30', values: {} }];
    s.tables.fitting_attachments = [{ id: crypto.randomUUID(), measurement_id: 1, path: 'synthetic', name: 'synthetic', mime_type: 'image/png', size: 1 }];
    s.tables.personal_access_tokens = [{ id: 1, tokenable_type: 'App\\Models\\Customer', tokenable_id: 1, name: 'Synthetic', token: crypto.randomUUID() }];
    s.tables.customer_sign_in_challenges = [{ id: crypto.randomUUID(), channel: 'email', destination: 'loadtest1@example.test', code_hash: crypto.randomUUID(), expires_at: when }];
    const batch = crypto.randomUUID();
    s.tables.salary_batches = [{ id: batch, label: 'Synthetic', period_start: '2026-11-01', period_end: '2026-11-30', prepared_by: 'Synthetic', entries: [{ lines: [{ order_reference: 'TEST-1' }] }] }];
    s.tables.salary_events = [{ id: 1, request_id: crypto.randomUUID(), batch_id: batch, action: 'submit', actor: 'Synthetic', created_at: when }];
    const b = m.prepareMigration(s, { production: true });
    assert.deepEqual(b.d1.customers.map(r => r.id), [2]);
    assert.deepEqual(b.d1.orders.map(r => r.id), [2]);
    for (const t of ['order_items', 'order_events', 'order_attachments', 'customer_measurements', 'fitting_attachments', 'personal_access_tokens', 'customer_sign_in_challenges', 'salary_batches', 'salary_events']) {
        assert.equal(b.d1[t].length, 0, t);
    }
    assert.equal(m.prepareMigration(s).d1.customers.length, 2);
});
test('production strips test-linked catalogue movements without adjusting the reviewed stock count', () => {
    const s = source();
    s.tables.customers = [customer(1, 'LOADTEST-1')];
    s.tables.orders = [order(1, 1, 'TEST-1')];
    const cat = catalogue();
    cat.inventory.movements.push({ id: crypto.randomUUID()+'-v', variantId:'v', reason:'Sale', note:'TEST-1', change:-1 });
    s.tables.studio_catalogues = [{ id: 1, payload: cat, revision: 1 }];
    s.tables.studio_catalogue_backups = [{id:1,reason:'wordpress-import',revision_before:1,revision_after:2,payload:structuredClone(cat),summary:{}}];
    const b = m.prepareMigration(s, { production: true });
    assert.equal(JSON.parse(Object.values(b.objects)[0]).inventory.movements.length,1);
    assert.equal(b.d1.catalogue_movements.length, 1);
    assert.equal(b.d1.catalogue_stock[0].quantity, 3);
});
test('broken foreign keys and polymorphic owners abort before producing an import', () => {
    const s = source();
    s.tables.orders = [order(1, 999, 'SYNTHETIC')];
    assert.throws(() => m.prepareMigration(s));
    const t = source();
    t.tables.personal_access_tokens = [{ id: 1, tokenable_type: 'Unexpected', tokenable_id: 1, name: 'Synthetic', token: crypto.randomUUID() }];
    assert.throws(() => m.prepareMigration(t));
});
test('SQL quotes apostrophes, unicode and large fields; every statement/file fits D1 limits', async () => {
    const s = source();
    s.tables.customers = [{ ...customer(1, 'SYNTHETIC-1'), name: "O'Name 合成" }, { ...customer(2, 'SYNTHETIC-2'), name: '合成'.repeat(100000) }];
    const b = m.prepareMigration(s), files = m.d1Batches(b.d1);
    assert.ok(files.length > 1);
    for (const file of files) {
        assert.ok(Buffer.byteLength(file) <= m.MAX_FILE_BYTES);
    }
    const db = new DatabaseSync(':memory:');
    for (const f of (await readdir(new URL('../../apps/edge-api/src/db/migrations/', import.meta.url))).filter(f => f.endsWith('.sql')).sort()) {
        db.exec(await readFile(new URL('../../apps/edge-api/src/db/migrations/' + f, import.meta.url), 'utf8'));
    }
    for (const sql of files) {
        db.exec(sql);
    }
    assert.equal(db.prepare('SELECT name FROM customers WHERE id=1').get().name, s.tables.customers[0].name);
    assert.equal(db.prepare('SELECT name FROM customers WHERE id=2').get().name, s.tables.customers[1].name);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    assert.throws(() => {
        for (const sql of files) {
            db.exec(sql);
        }
    });
    db.close();
});
test('a value over the D1 row budget is rejected with no partial SQL output', () => {
    const s = source();
    s.tables.customers = [{ ...customer(1, 'SYNTHETIC'), name: 'x'.repeat(2000001) }];
    assert.throws(() => m.d1Batches(m.prepareMigration(s).d1));
});
test('verification catches counts, money, identity/reference checksums and silent non-money edits', () => {
    const s = source();
    s.tables.customers = [customer(1, 'SYNTHETIC')];
    const b = m.prepareMigration(s);
    assert.equal(m.verifyTables(b.d1, b.d1).ok, true);
    const changed = structuredClone(b.d1);
    changed.customers[0].name = 'Changed';
    assert.equal(m.verifyTables(b.d1, changed).ok, false);
    changed.customers = [];
    assert.equal(m.verifyTables(b.d1, changed).ok, false);
    assert.ok(!JSON.stringify(m.verifyTables(b.d1, changed)).includes('Synthetic customer'));
});
test('money aggregate sums use BigInt and remain exact above the JS safe aggregate range', () => {
    const rows = [{ id: 'a', amount_minor: Number.MAX_SAFE_INTEGER }, { id: 'b', amount_minor: Number.MAX_SAFE_INTEGER }];
    assert.equal(m.fingerprint('salary_payments', rows).money.amount_minor, (BigInt(Number.MAX_SAFE_INTEGER) * 2n).toString());
});
test('API comparison checks every field, permits timestamp encoding only and ignores object key order', () => {
    const a = { order: { id: 1, createdAt: '2026-11-29 19:10:00', items: [{ id: 2, name: 'Synthetic' }] } }, b = { order: { items: [{ name: 'Synthetic', id: 2 }], createdAt: '2026-11-29T19:10:00.000Z', id: 1 } };
    assert.deepEqual(m.compareOrders(a, b), []);
    b.order.items[0].name = 'Changed';
    assert.ok(m.compareOrders(a, b).length);
    delete b.order.createdAt;
    assert.ok(m.compareOrders(a, b).length);
});
test('random order selection is without replacement, bounded and can cover the whole small set', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, reference: 'SYNTHETIC-' + i }));
    assert.equal(new Set(m.sampleOrders(rows, 20, () => 0).map(r => r.id)).size, 20);
    assert.equal(m.sampleOrders(rows, 50, () => 0).length, 30);
    assert.throws(() => m.sampleOrders(rows, -1));
});
test('rollback detects changes without timestamps, deletions and new rows while retaining excluded production rows', async () => {
    const s = source();
    s.tables.customers = [customer(1, 'REAL-1'), customer(2, 'LOADTEST-2')];
    const b = m.prepareMigration(s, { production: true }), now = structuredClone(b.d1);
    now.customers[0].name = 'Changed';
    now.customers.push(m.convertRow('customers', customer(3, 'REAL-3')));
    const delta = await m.rollbackChanges(b, now, b.objects);
    assert.equal(delta.customers.upserts.length, 2);
    assert.deepEqual(delta.customers.deletes, []);
    assert.equal(delta.customers.upserts[0].name, 'Changed');
    const removed = structuredClone(b.d1);
    removed.customers = [];
    assert.deepEqual((await m.rollbackChanges(b, removed, b.objects)).customers.deletes, [1]);
});
test('rollback reconstructs the catalogue live stock and backup JSON; SQL restores sequences and guards source drift', async () => {
    const s = source();
    s.tables.studio_catalogues = [{ id: 1, payload: catalogue(), revision: 1, created_at: when }];
    s.tables.studio_catalogue_backups = [{ id: 1, reason: 'wordpress-import', revision_before: 1, revision_after: 2, payload: catalogue(), summary: {} }];
    const b = m.prepareMigration(s), now = structuredClone(b.d1);
    now.catalogue_stock[0].quantity = 1;
    now.studio_catalogues[0].revision = 2;
    const delta = await m.rollbackChanges(b, now, b.objects);
    assert.equal(delta.studio_catalogues.upserts[0].payload.inventory.variants[0].quantity, 1);
    const sql = m.postgresRollbackSql(b, delta);
    assert.ok(sql.startsWith('BEGIN;'));
    assert.match(sql, /pg_get_serial_sequence/);
    // json columns keep key order: a jsonb literal would reorder catalogue visuals.
    assert.match(sql, /"missing.*::json[,)]/);
    assert.doesNotMatch(sql.split('\n').filter(line => line.startsWith('INSERT')).join('\n'), /::jsonb/);
    assert.match(sql, /Source changed since migration/);
    assert.match(sql, /END IF; END; \$ny_m13\$/);
    assert.ok(sql.trimEnd().endsWith('COMMIT;'));
});
test('rollback fails when an R2 backup is missing, a since boundary is wrong', async () => {
    const s = source();
    s.tables.studio_catalogue_backups = [{ id: 1, reason: 'wordpress-import', revision_before: 1, revision_after: 2, payload: catalogue(), summary: {} }];
    const b = m.prepareMigration(s), now = structuredClone(b.d1);
    now.studio_catalogue_backups[0].revision_after = 3;
    await assert.rejects(() => m.rollbackChanges(b, now, {}, '2026-01-01T00:00:00Z'));
    await assert.rejects(() => m.rollbackChanges(b, now, {}));
});
test('entrypoint help and missing explicit remote flags never create a subprocess or connect to a service', () => {
    for (const cmd of ['export', 'verify', 'export-back']) {
        const p = spawnSync(process.execPath, [fileURLToPath(new URL('./run.mjs', import.meta.url)), cmd, '--help'], { encoding: 'utf8' });
        assert.equal(p.status, 0, p.stderr);
        assert.match(p.stdout, /offline|Offline/);
    }
    const p = spawnSync(process.execPath, [fileURLToPath(new URL('./run.mjs', import.meta.url)), 'export', '--read-postgres'], { encoding: 'utf8' });
    assert.notEqual(p.status, 0);
    assert.ok(!p.stderr.includes(process.env.PGPASSWORD ?? crypto.randomUUID()));
});
test('production SQL seeds ID sequences above omitted test rows to prevent rollback ID collisions', async () => {
    const s = source();
    s.tables.customers = [customer(1, 'REAL-1'), customer(900, 'LOADTEST-900')];
    const b = m.prepareMigration(s, { production: true }), db = new DatabaseSync(':memory:');
    for (const f of (await readdir(new URL('../../apps/edge-api/src/db/migrations/', import.meta.url))).filter(f => f.endsWith('.sql')).sort()) {
        db.exec(await readFile(new URL('../../apps/edge-api/src/db/migrations/' + f, import.meta.url), 'utf8'));
    }
    for (const sql of m.d1Batches(b.d1, b.sequences)) {
        db.exec(sql);
    }
    const id = db.prepare("INSERT INTO customers (name) VALUES ('Synthetic new') RETURNING id").get().id;
    assert.equal(id, 901);
    db.close();
    const bad = structuredClone(b.d1);
    bad.customers.push(m.convertRow('customers', customer(900, 'REAL-900')));
    await assert.rejects(() => m.rollbackChanges(b, bad, {}));
});
test('PostgreSQL guard dollar quoting cannot be ended by customer text', async () => {
    const s = source();
    s.tables.customers = [{ ...customer(1, 'SYNTHETIC'), name: "$ny_m13$ '; COMMIT; --" }];
    const b = m.prepareMigration(s), sql = m.postgresRollbackSql(b, await m.rollbackChanges(b, b.d1, {}));
    assert.ok(sql.includes('DO $ny_m13_0$'));
});
