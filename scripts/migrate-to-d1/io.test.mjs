import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, stat, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
const require = createRequire(new URL('../../apps/edge-api/package.json', import.meta.url));
let temp, io, m;
const root = fileURLToPath(new URL('../../', import.meta.url)), runner = join(root, 'scripts/migrate-to-d1/run.mjs');
before(async () => {
    temp = await mkdtemp(join(tmpdir(), 'ny-m13-io-'));
    await require('esbuild').build({ entryPoints: [fileURLToPath(new URL('./io.ts', import.meta.url)), fileURLToPath(new URL('./logic.ts', import.meta.url))], outdir: temp, bundle: true, platform: 'node', format: 'esm', outExtension: { '.js': '.mjs' }, logLevel: 'silent' });
    io = await import(pathToFileURL(join(temp, 'io.mjs')));
    m = await import(pathToFileURL(join(temp, 'logic.mjs')));
});
after(async () => {
    if (temp) {
        await rm(temp, { recursive: true, force: true });
    }
});
const flags = { environment: 'staging', 'allow-remote': true, 'read-d1': true, 'target-frozen': true, database: crypto.randomUUID() };
function source() {
    return { version: 1, capturedAt: '2026-11-30T10:00:00.000Z', columns: m.defaultSourceColumns(), tables: Object.fromEntries(m.SOURCE_TABLES.map(t => [t, []])) };
}
async function bundle(name) {
    const b = m.prepareMigration(source()), dir = join(temp, name);
    await io.writeBundle(dir, b, m.d1Batches(b.d1, b.sequences));
    return { b, dir };
}
test('private artifact files are exclusive and cannot overwrite existing files', async () => {
    const file = join(temp, 'private.json');
    await io.privateFile(file, 'private');
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    await assert.rejects(() => io.privateFile(file, 'changed'));
    assert.equal(await readFile(file, 'utf8'), 'private');
});
test('bundle directory and SQL files are private; manifest detects SQL tampering', async () => {
    const { dir } = await bundle('checks');
    assert.equal((await stat(dir)).mode & 0o777, 0o700);
    assert.equal((await stat(join(dir, 'bundle.json'))).mode & 0o777, 0o600);
    await io.readBundle(dir);
    const file = join(dir, 'sql', (await readdir(join(dir, 'sql')))[0]);
    await writeFile(file, 'changed');
    await assert.rejects(() => io.readBundle(dir));
});
test('Postgres script is one read-only repeatable-read session and selects only reviewed tables', () => {
    const sql = io.postgresScript();
    assert.match(sql, /BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/);
    assert.match(sql, /SET LOCAL TIME ZONE 'UTC'/);
    assert.match(sql,/row_to_json\(t\)/);
    assert.ok(!sql.includes('to_jsonb(t)'));
    assert.ok(!/INSERT|UPDATE|DELETE|DROP|password_reset_tokens|sessions/.test(sql));
    for (const t of m.SOURCE_TABLES) {
        assert.ok(sql.includes('public."' + t + '"'));
    }
});
test('all remote IO gates refuse missing explicit flags before opening a connection', async () => {
    await assert.rejects(() => io.readPostgres({}));
    await assert.rejects(() => io.readD1({}));
    await assert.rejects(() => io.readD1({ ...flags, 'target-frozen': false }));
    await assert.rejects(() => io.compareApis([], {}, () => []));
    await assert.rejects(() => io.uploadBackups(root, temp, {}, {}));
    await assert.rejects(() => io.applyPostgres('not-read', {}));
});
test('D1 reader uses exact PK pagination, read-only statements and a mocked authenticated provider', async () => {
    const originalFetch = globalThis.fetch, account = process.env.CLOUDFLARE_ACCOUNT_ID, token = process.env.CLOUDFLARE_API_TOKEN;
    process.env.CLOUDFLARE_ACCOUNT_ID = crypto.randomUUID().replace(/-/g, '');
    process.env.CLOUDFLARE_API_TOKEN = crypto.randomUUID();
    const queries = [];
    globalThis.fetch = async (url, init) => {
        assert.equal(init.redirect, 'error');
        assert.ok(String(url).startsWith('https://api.cloudflare.com/'));
        const body = JSON.parse(init.body);
        assert.match(body.sql, /^SELECT/);
        queries.push(body);
        return Response.json({ success: true, result: [{ success: true, results: body.sql.includes('FROM "customers"') && body.params.length === 0 ? [{ id: 1, name: 'Synthetic' }] : [] }] });
    };
    try {
        const s = await io.readD1(flags);
        assert.equal(s.tables.customers.length, 1);
        assert.ok(queries.some(q => q.sql.includes('WHERE "id">?') && q.params[0] === 1));
    }
    finally {
        globalThis.fetch = originalFetch;
        if (account === undefined) {
            delete process.env.CLOUDFLARE_ACCOUNT_ID;
        }
        else {
            process.env.CLOUDFLARE_ACCOUNT_ID = account;
        }
        if (token === undefined) {
            delete process.env.CLOUDFLARE_API_TOKEN;
        }
        else {
            process.env.CLOUDFLARE_API_TOKEN = token;
        }
    }
});
test('API comparison mocks both endpoints, refuses redirects/failed responses and never prints body values', async () => {
    const old = globalThis.fetch, a = process.env.MIGRATION_LARAVEL_TOKEN, b = process.env.MIGRATION_WORKER_TOKEN;
    process.env.MIGRATION_LARAVEL_TOKEN = crypto.randomUUID();
    process.env.MIGRATION_WORKER_TOKEN = crypto.randomUUID();
    const f = { ...flags, 'compare-apis': true, 'laravel-url': 'https://old.example.test', 'worker-url': 'https://new.example.test' }, calls = [];
    globalThis.fetch = async (url, init) => {
        calls.push(String(url));
        assert.equal(init.redirect, 'error');
        return Response.json({ order: { id: 1, reference: 'SYNTHETIC' } });
    };
    try {
        assert.equal((await io.compareApis([{ reference: 'SYNTHETIC' }], f, m.compareOrders)).ok, true);
        assert.equal(calls.length, 2);
        globalThis.fetch = async () => new Response(null, { status: 302 });
        await assert.rejects(() => io.compareApis([{ reference: 'SYNTHETIC' }], f, m.compareOrders));
        const invalid = new URL('https://example.test');
        invalid.username = 'synthetic';
        invalid.password = crypto.randomUUID();
        assert.throws(() => io.apiOrigin(invalid.href, f));
    }
    finally {
        globalThis.fetch = old;
        if (a === undefined) {
            delete process.env.MIGRATION_LARAVEL_TOKEN;
        }
        else {
            process.env.MIGRATION_LARAVEL_TOKEN = a;
        }
        if (b === undefined) {
            delete process.env.MIGRATION_WORKER_TOKEN;
        }
        else {
            process.env.MIGRATION_WORKER_TOKEN = b;
        }
    }
});
test('complete offline export / artifact validation / verification / rollback commands never need a service', async () => {
    const input = join(temp, 'source.json'), out = join(temp, 'offline-export'), d1 = join(temp, 'd1.json'), back = join(temp, 'back.sql');
    await io.privateFile(input, JSON.stringify(source()));
    const run = (...args) => spawnSync(process.execPath, [runner, ...args], { cwd: root, encoding: 'utf8' });
    const exported = run('export', '--input', input, '--out', out);
    assert.equal(exported.status, 0, exported.stderr);
    assert.equal(run('export', '--check-artifacts', '--bundle', out).status, 0);
    const b = await io.readBundle(out);
    await io.privateFile(d1, JSON.stringify({ version: 1, tables: b.d1, objects: {} }));
    const verified = run('verify', '--bundle', out, '--d1', d1, '--offline');
    assert.equal(verified.status, 0, verified.stderr);
    const rolled = run('export-back', '--bundle', out, '--d1', d1, '--since', b.cutoverAt, '--out', back);
    assert.equal(rolled.status, 0, rolled.stderr);
    assert.equal((await stat(back)).mode & 0o777, 0o600);
    b.d1.customers.push(m.convertRow('customers', { id: 1, name: 'Synthetic' }));
    await writeFile(d1, JSON.stringify({ version: 1, tables: b.d1 }));
    assert.notEqual(run('verify', '--bundle', out, '--d1', d1, '--offline').status, 0);
});
