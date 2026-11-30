/** Explicit IO boundary. Importing this module never creates a connection or subprocess. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { mkdir, open, readFile, rm, mkdtemp, stat } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import { SOURCE_TABLES, MIGRATED_TABLES, primaryKey, ident, fail, MigrationError, digest, type Source, type Bundle, type Tables, type Row } from './logic';
export type Flags = Record<string, string | boolean | undefined>;
const MAX_INPUT = 512 * 1024 * 1024;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export function required(flags: Flags, key: string): string {
    const v = flags[key];
    if (typeof v !== 'string' || !v.trim()) {
        fail('A required argument is missing. Use --help.');
    }
    return v;
}
export function remote(flags: Flags) {
    if (flags['allow-remote'] !== true) {
        fail('Remote IO requires explicit --allow-remote.');
    }
    if (!['staging', 'production'].includes(required(flags, 'environment'))) {
        fail('Select staging or production explicitly.');
    }
}
export async function readJson<T>(path: string): Promise<T> {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_INPUT) {
        fail('Private input exceeds the supported size.');
    }
    return JSON.parse(await readFile(path, 'utf8')) as T;
}
export async function privateFile(path: string, text: string) {
    const file = await open(path, 'wx', 0o600);
    try {
        await file.chmod(0o600);
        await file.writeFile(text);
        await file.sync();
    }
    catch (e) {
        await file.close();
        await rm(path, { force: true });
        throw e;
    }
    await file.close();
}
export async function newDirectory(path: string) {
    await mkdir(path, { mode: 0o700 });
}
export function inside(root: string, name: string) {
    const full = resolve(root, name), rel = relative(resolve(root), full);
    if (!rel || rel.startsWith('..') || rel.startsWith('/')) {
        fail('Unsafe artifact path.');
    }
    return full;
}
export async function readBundle(root: string): Promise<Bundle> {
    const bundle = await readJson<Bundle>(join(root, 'bundle.json'));
    if (bundle.version !== 1 || !bundle.source || !bundle.d1) {
        fail('Unsupported migration bundle.');
    }
    const manifest = await readJson<{
        bundleSha256: string;
        files: {
            file: string;
            sha256: string;
            bytes: number;
        }[];
        objects: {
            key: string;
            file: string;
            sha256: string;
        }[];
    }>(join(root, 'manifest.json'));
    if (digest(bundle) !== manifest.bundleSha256) {
        fail('Migration bundle checksum differs.');
    }
    for (const f of manifest.files) {
        const text = await readFile(inside(root, f.file), 'utf8');
        if (sha256(text) !== f.sha256 || Buffer.byteLength(text) !== f.bytes) {
            fail('SQL artifact checksum differs.');
        }
    }
    for (const f of manifest.objects) {
        const text = await readFile(inside(root, f.file), 'utf8');
        if (sha256(text) !== f.sha256 || text !== bundle.objects[f.key]) {
            fail('R2 artifact checksum differs.');
        }
    }
    return bundle;
}
export async function writeBundle(root: string, bundle: Bundle, batches: string[]) {
    await newDirectory(root);
    try {
        await privateFile(join(root, 'bundle.json'), JSON.stringify(bundle));
        await newDirectory(join(root, 'sql'));
        await newDirectory(join(root, 'r2'));
        const files = [];
        for (let i = 0; i < batches.length; i++) {
            const name = 'sql/' + String(i + 1).padStart(6, '0') + '.sql';
            await privateFile(inside(root, name), batches[i]);
            files.push({ file: name, sha256: sha256(batches[i]), bytes: Buffer.byteLength(batches[i]) });
        }
        const objects = [];
        for (const [key, body] of Object.entries(bundle.objects)) {
            if (!/^catalogue-backups\/migration-\d+-[a-f0-9]{64}\.json$/.test(key)) {
                fail('Unsupported catalogue backup key.');
            }
            const file = 'r2/' + key;
            await mkdir(join(root, 'r2', 'catalogue-backups'), { mode: 0o700, recursive: true });
            await privateFile(inside(root, file), body);
            objects.push({ key, file, sha256: sha256(body) });
        }
        await privateFile(join(root, 'manifest.json'), JSON.stringify({ version: 1, cutoverAt: bundle.cutoverAt, production: bundle.production, bundleSha256: digest(bundle), files, objects, excluded: bundle.excluded }, null, 2) + '\n');
    }
    catch (e) {
        await rm(root, { recursive: true, force: true });
        throw e;
    }
}
/** One read-only repeatable-read psql session, table by table; only reviewed public tables. */
export function postgresScript(): string {
    const sql = ["BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;", "SET LOCAL TIME ZONE 'UTC';", "SELECT json_build_object('kind','snapshot','capturedAt',to_char(transaction_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')); "];
    for (const t of SOURCE_TABLES) {
        sql.push(`SELECT json_build_object('kind','schema','table','${t}','columns',json_object_agg(column_name,data_type)) FROM information_schema.columns WHERE table_schema='public' AND table_name='${t}';`, `SELECT json_build_object('kind','row','table','${t}','row',row_to_json(t)) FROM public.${ident(t)} t ORDER BY ${ident(primaryKey(t))};`);
    }
    sql.push('COMMIT;');
    return sql.join('\n');
}
function pgEnvironment() {
    for (const k of ['PGHOST', 'PGDATABASE', 'PGUSER']) {
        if (!process.env[k]) {
            fail('Configure the PostgreSQL environment explicitly.');
        }
    }
    if (!['verify-full', 'verify-ca', 'require'].includes(process.env.PGSSLMODE ?? '')) {
        fail('Explicit PostgreSQL TLS settings are required.');
    }
    return { ...process.env, PGAPPNAME: 'ny-atelier-m13', PGCONNECT_TIMEOUT: '15' };
}
export async function readPostgres(flags: Flags): Promise<Source> {
    remote(flags);
    if (flags['read-postgres'] !== true || flags['source-frozen'] !== true) {
        fail('PostgreSQL reads require --read-postgres and --source-frozen.');
    }
    const env = pgEnvironment(), child = spawn('psql', ['--no-psqlrc', '--no-password', '--quiet', '--tuples-only', '--no-align', '--set', 'ON_ERROR_STOP=1'], { env, stdio: ['pipe', 'pipe', 'ignore'] }), done = new Promise<void>((resolve, reject) => {
        child.on('error', () => reject(new MigrationError('PostgreSQL reader failed.')));
        child.on('close', code => code === 0 ? resolve() : reject(new MigrationError('PostgreSQL reader failed.')));
    });
    done.catch(() => {
    });
    child.stdin.on('error', () => {
    });
    child.stdin.end(postgresScript());
    const source: Source = { version: 1, capturedAt: '', columns: {}, tables: Object.fromEntries(SOURCE_TABLES.map(t => [t, []])) };
    let bytes = 0;
    try {
        for await (const line of createInterface({ input: child.stdout })) {
            bytes += Buffer.byteLength(line);
            if (bytes > MAX_INPUT) {
                fail('PostgreSQL snapshot exceeds the operator memory budget.');
            }
            if (!line.trim()) {
                continue;
            }
            const r = JSON.parse(line) as {
                kind: string;
                table: string;
                capturedAt: string;
                columns: Record<string, string>;
                row: Row;
            };
            if (r.kind === 'snapshot') {
                source.capturedAt = r.capturedAt;
            }
            else if (!SOURCE_TABLES.includes(r.table as never)) {
                fail('Unreviewed source table.');
            }
            else if (r.kind === 'schema') {
                source.columns[r.table] = r.columns;
            }
            else if (r.kind === 'row') {
                source.tables[r.table].push(r.row);
            }
            else {
                fail('Invalid source record.');
            }
        }
        await done;
        return source;
    }
    catch (e) {
        child.kill();
        await done.catch(() => {
        });
        throw e;
    }
}
export type D1Snapshot = {
    version: 1;
    capturedAt: string;
    tables: Tables;
    objects: Record<string, string>;
};
/** Reader is paged by PK, never OFFSET; operator must freeze writes for a coherent multi-query snapshot. */
export async function readD1(flags: Flags): Promise<D1Snapshot> {
    remote(flags);
    if (flags['read-d1'] !== true || flags['target-frozen'] !== true) {
        fail('D1 reads require --read-d1 and --target-frozen.');
    }
    const account = process.env.CLOUDFLARE_ACCOUNT_ID, token = process.env.CLOUDFLARE_API_TOKEN, database = required(flags, 'database');
    if (!account || !/^[a-f0-9]{32}$/i.test(account) || !token || /^0{8}(-0{4}){3}-0{12}$/.test(database) || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(database)) {
        fail('Configure the Cloudflare identity and database explicitly.');
    }
    const tables: Tables = {};
    for (const t of MIGRATED_TABLES) {
        tables[t] = [];
        // Whole-document rows can be large; ordinary rows use bigger pages so the API's request limit is not reached.
        const pk = primaryKey(t), page = ['studio_catalogues', 'size_chart_publications', 'salary_batches', 'salary_events'].includes(t) ? 10 : 200;
        let last: unknown;
        while (true) {
            const sql = `SELECT * FROM ${ident(t)}${last === undefined ? '' : ` WHERE ${ident(pk)}>?`} ORDER BY ${ident(pk)} LIMIT ${page}`, response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/query`, { method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ sql, params: last === undefined ? [] : [last] }), signal: AbortSignal.timeout(30000) });
            if (!response.ok) {
                fail('D1 snapshot query failed.');
            }
            const data = await response.json() as {
                success: boolean;
                result: {
                    success: boolean;
                    results: Row[];
                }[];
            };
            if (!data.success || data.result?.length !== 1 || !data.result[0].success || !Array.isArray(data.result[0].results)) {
                fail('D1 snapshot query failed.');
            }
            const rows = data.result[0].results;
            tables[t].push(...rows);
            if (!rows.length) {
                break;
            }
            const next = rows.at(-1)![pk];
            if (next === undefined || next === last) {
                fail('D1 pagination made no progress.');
            }
            last = next;
        }
    }
    return { version: 1, capturedAt: new Date().toISOString(), tables, objects: {} };
}
async function command(file: string, args: string[], root: string, env = process.env): Promise<void> {
    await new Promise<void>((resolve, reject) => {
        const child = spawn(file, args, { cwd: root, env: { ...env, WRANGLER_WRITE_LOGS: 'false', WRANGLER_LOG_SANITIZE: 'true', WRANGLER_SEND_METRICS: 'false' }, stdio: 'ignore' });
        child.on('error', () => reject(new MigrationError('The explicit operator command failed.')));
        child.on('close', code => code === 0 ? resolve() : reject(new MigrationError('The explicit operator command failed.')));
    });
}
function bucket(flags: Flags) {
    remote(flags);
    const value = required(flags, 'bucket');
    if (value !== `ny-atelier-media-${required(flags, 'environment')}`) {
        fail('The bucket must match the selected environment.');
    }
    return value;
}
export async function uploadBackups(root: string, bundleRoot: string, bundle: Bundle, flags: Flags) {
    const name = bucket(flags);
    if (flags['upload-r2'] !== true) {
        fail('R2 upload requires --upload-r2.');
    }
    for (const [key, body] of Object.entries(bundle.objects)) {
        if (!/^catalogue-backups\/migration-\d+-[a-f0-9]{64}\.json$/.test(key)) {
            fail('Unsafe backup object key.');
        }
        const file = inside(bundleRoot, 'r2/' + key);
        if (await readFile(file, 'utf8') !== body) {
            fail('R2 artifact checksum differs.');
        }
        await command(process.execPath, [join(root, 'apps/edge-api/node_modules/wrangler/bin/wrangler.js'), 'r2', 'object', 'put', name + '/' + key, '--file', file, '--remote', '--env', required(flags, 'environment'), '--content-type', 'application/json'], join(root, 'apps/edge-api'));
    }
}
export async function downloadBackups(root: string, snapshot: D1Snapshot, flags: Flags) {
    const name = bucket(flags);
    if (flags['download-r2'] !== true) {
        fail('R2 download requires --download-r2.');
    }
    const dir = await mkdtemp(join(root, 'apps/edge-api/.wrangler/m13-r2-'));
    try {
        for (const row of snapshot.tables.studio_catalogue_backups) {
            const key = String(row.payload_key);
            if (!/^catalogue-backups\/[a-zA-Z0-9-]+\.json$/.test(key)) {
                fail('Unsafe backup object key.');
            }
            const file = join(dir, 'backup.json');
            await command(process.execPath, [join(root, 'apps/edge-api/node_modules/wrangler/bin/wrangler.js'), 'r2', 'object', 'get', name + '/' + key, '--file', file, '--remote', '--env', required(flags, 'environment')], join(root, 'apps/edge-api'));
            const handle = await open(file, 'r+');
            await handle.chmod(0o600);
            await handle.close();
            snapshot.objects[key] = await readFile(file, 'utf8');
            await rm(file);
        }
        return snapshot;
    }
    finally {
        await rm(dir, { recursive: true, force: true });
    }
}
export async function applyPostgres(file: string, flags: Flags) {
    remote(flags);
    if (flags['apply-postgres'] !== true || flags['target-frozen'] !== true) {
        fail('PostgreSQL writes require --apply-postgres and --target-frozen.');
    }
    await command('psql', ['--no-psqlrc', '--no-password', '--quiet', '--set', 'ON_ERROR_STOP=1', '--file', file], process.cwd(), pgEnvironment());
}
export function apiOrigin(value: string, flags: Flags): URL {
    let url: URL;
    try {
        url = new URL(value);
    }
    catch {
        return fail('Invalid API origin.');
    }
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || !(url.protocol === 'https:' || (flags['allow-local-http'] === true && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
        fail('Use an explicit HTTPS API origin without credentials or path.');
    }
    return url;
}
export async function compareApis(orders: Row[], flags: Flags, compare: (a: unknown, b: unknown) => string[]) {
    remote(flags);
    if (flags['compare-apis'] !== true) {
        fail('API reads require --compare-apis.');
    }
    const a = apiOrigin(required(flags, 'laravel-url'), flags), b = apiOrigin(required(flags, 'worker-url'), flags), tokenA = process.env.MIGRATION_LARAVEL_TOKEN, tokenB = process.env.MIGRATION_WORKER_TOKEN;
    if (!tokenA || !tokenB) {
        fail('Configure both API credentials in the environment.');
    }
    let mismatches = 0;
    for (const order of orders) {
        const bodies = [];
        for (const [base, token] of [[a, tokenA], [b, tokenB]] as const) {
            const url = new URL('/api/demo/staff/orders/' + encodeURIComponent(String(order.reference)), base);
            const response = await fetch(url, { redirect: 'error', headers: { Accept: 'application/json', Authorization: 'Bearer ' + token, ...(base === a && process.env.MIGRATION_LARAVEL_COOKIE ? { Cookie: process.env.MIGRATION_LARAVEL_COOKIE } : {}) }, signal: AbortSignal.timeout(30000) });
            if (!response.ok) {
                fail('An API order sample could not be read.');
            }
            bodies.push(await response.json());
        }
        if (compare(bodies[0], bodies[1]).length) {
            mismatches++;
        }
    }
    return { sampled: orders.length, mismatches, ok: mismatches === 0 };
}
