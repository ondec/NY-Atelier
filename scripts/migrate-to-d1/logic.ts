/** Pure migration/conversion/verification logic. No connections, filesystem reads or remote defaults. */
import { createHash, randomInt } from 'node:crypto';
import snapshot from '../../apps/edge-api/src/db/migrations/meta/0011_snapshot.json';
import { isoUtc, parseUtcTimestamp } from '../../apps/edge-api/src/db/dates';
import { replaceStatements, loadCatalogue, type Catalogue } from '../../apps/edge-api/src/modules/studio/catalogue';
export type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;
type Column = {
    name: string;
    type: string;
    notNull: boolean;
    primaryKey: boolean;
    autoincrement?: boolean;
    default?: unknown;
};
type Table = {
    columns: Record<string, Column>;
    foreignKeys: Record<string, {
        tableTo: string;
        columnsFrom: string[];
        columnsTo: string[];
    }>;
};
export const SCHEMA = snapshot.tables as unknown as Record<string, Table>;
export const SOURCE_TABLES = ['users', 'customers', 'delivery_zones', 'delivery_start_points', 'staff_members', 'consultations', 'customer_measurements', 'fitting_attachments', 'orders', 'order_items', 'order_events', 'order_attachments', 'studio_sales', 'salary_batches', 'salary_events', 'salary_payments', 'customer_auth_events', 'customer_sign_in_challenges', 'passkeys', 'personal_access_tokens', 'staff_activation_tokens', 'studio_catalogues', 'studio_catalogue_backups', 'size_chart_publications'] as const;
const JSON_COLUMNS: Record<string, string[]> = { customer_measurements: ['values', 'additional_measurements', 'pieces'], consultations: ['options'], personal_access_tokens: ['abilities'], salary_batches: ['entries'], salary_events: ['snapshot'], studio_sales: ['receipt'], customer_auth_events: ['details'], passkeys: ['credential'], studio_catalogues: ['payload'], studio_catalogue_backups: ['summary'], size_chart_publications: ['payload'], catalogue_products: ['payload'], catalogue_colours: ['payload'], catalogue_stock: ['payload'], catalogue_collections: ['payload'], catalogue_movements: ['payload'] };
const DATES = new Set(['measured_on', 'period_start', 'period_end', 'paid_on', 'expected_completion_date', 'delivery_due_from', 'delivery_due_by', 'preferredDate', 'confirmedDate']);
const NONCES = new Set(['update_nonce', 'create_nonce', 'staff_mutation_nonce', 'verification_nonce']);
const WORKER_COLUMNS: Record<string, string[]> = { users: ['staff_auth_version', 'staff_mutation_nonce'], orders: ['update_nonce'], consultations: ['update_nonce'], customer_measurements: ['create_nonce'], salary_batches: ['update_nonce'], order_events: ['external_delivered_at'], passkeys: ['version'], customer_sign_in_challenges: ['delivery_payload', 'verification_nonce'] };
export const SPLIT_TABLES = ['catalogue_products', 'catalogue_colours', 'catalogue_stock', 'catalogue_collections', 'catalogue_movements', 'catalogue_revisions'];
export const MIGRATED_TABLES = [...SOURCE_TABLES, ...SPLIT_TABLES];
export const MAX_SQL_BYTES = 90000, MAX_FILE_BYTES = 1000000, MAX_ROW_BYTES = 1900000;
export type Source = {
    version: 1;
    capturedAt: string;
    columns: Record<string, Record<string, string>>;
    tables: Tables;
};
export type Bundle = {
    version: 1;
    cutoverAt: string;
    production: boolean;
    source: Source;
    d1: Tables;
    objects: Record<string, string>;
    sequences: Record<string, number>;
    excluded: Record<string, number>;
};
export class MigrationError extends Error {
}
export function fail(message: string): never {
    throw new MigrationError(message);
}
export const isObject = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);
export function stable(value: unknown): string {
    return JSON.stringify(canonical(value));
}
function canonical(v: unknown): unknown {
    if (Array.isArray(v)) {
        return v.map(canonical);
    }
    if (isObject(v)) {
        return Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])]));
    }
    return v;
}
export const digest = (v: unknown) => createHash('sha256').update(stable(v)).digest('hex');
export function dateOnly(value: unknown): string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value + 'T00:00:00Z')) || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value) {
        fail('Invalid date-only value.');
    }
    return value;
}
export function timestamp(value: unknown): string {
    if (typeof value !== 'string') {
        fail('Invalid timestamp.');
    }
    dateOnly(value.slice(0, 10));
    const clock = value.match(/[T ](\d{2}):(\d{2}):(\d{2})/);
    if (!clock || Number(clock[1]) > 23 || Number(clock[2]) > 59 || Number(clock[3]) > 59) {
        fail('Invalid timestamp.');
    }
    const input = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(value) ? value.replace('T', ' ') : value;
    const epoch = parseUtcTimestamp(input);
    if (!Number.isFinite(epoch)) {
        fail('Invalid timestamp.');
    }
    return isoUtc(epoch);
}
export function sourceColumnNames(table: string): string[] {
    if (!SOURCE_TABLES.includes(table as never)) {
        fail('Unknown source table.');
    }
    const columns = Object.keys(SCHEMA[table].columns).filter(c => !(WORKER_COLUMNS[table] ?? []).includes(c) && !(table === 'studio_catalogue_backups' && c === 'payload_key'));
    if (table === 'studio_catalogue_backups') {
        columns.push('payload');
    }
    return columns;
}
export function defaultSourceColumns(): Source['columns'] {
    return Object.fromEntries(SOURCE_TABLES.map(t => [t, Object.fromEntries(sourceColumnNames(t).map(c => [c, c === 'payload' && t === 'studio_catalogue_backups' || JSON_COLUMNS[t]?.includes(c) ? 'json' : DATES.has(c) ? 'date' : c.endsWith('_at') ? 'timestamp without time zone' : typeof SCHEMA[t].columns[c]?.default === 'boolean' ? 'boolean' : SCHEMA[t].columns[c]?.type === 'integer' ? 'bigint' : SCHEMA[t].columns[c]?.type === 'real' ? 'numeric' : 'text']))]));
}
function json(v: unknown): string {
    try {
        const value = typeof v === 'string' ? JSON.parse(v) : v;
        const check = (item: unknown): void => {
            if (typeof item === 'number' && (!Number.isFinite(item) || Number.isInteger(item) && !Number.isSafeInteger(item))) {
                fail('Unsafe JSON number.');
            }
            if (Array.isArray(item)) {
                item.forEach(check);
            }
            else if (isObject(item)) {
                Object.values(item).forEach(check);
            }
        };
        check(value);
        return JSON.stringify(value);
    }
    catch {
        return fail('Invalid JSON column.');
    }
}
function fallback(c: Column): unknown {
    if (Object.hasOwn(c, 'default')) {
        const v = c.default;
        return typeof v === 'string' && /^'.*'$/.test(v) ? v.slice(1, -1).replace(/''/g, "'") : v;
    }
    if (!c.notNull) {
        return null;
    }
    return fail('Missing required column.');
}
export function convertRow(table: string, input: Row): Row {
    const spec = SCHEMA[table];
    if (!spec || !isObject(input)) {
        fail('Unknown table or invalid row.');
    }
    for (const name of Object.keys(input)) {
        if (!Object.hasOwn(spec.columns, name)) {
            fail('Unmapped source column.');
        }
    }
    const result: Row = {};
    for (const [name, column] of Object.entries(spec.columns)) {
        let value = NONCES.has(name) ? null : Object.hasOwn(input, name) ? input[name] : fallback(column);
        if (value === null) {
            if (column.notNull) {
                fail('NULL in a required column.');
            }
            result[name] = null;
            continue;
        }
        if (JSON_COLUMNS[table]?.includes(name)) {
            value = json(value);
        }
        else if (DATES.has(name)) {
            value = dateOnly(value);
        }
        else if (column.type === 'text' && name.endsWith('_at')) {
            value = timestamp(value);
        }
        else if (typeof column.default === 'boolean') {
            if (value === true || value === 1 || value === '1') {
                value = 1;
            }
            else if (value === false || value === 0 || value === '0') {
                value = 0;
            }
            else {
                fail('Invalid boolean.');
            }
        }
        else if (column.type === 'integer') {
            if (typeof value === 'string' && !/^-?\d+$/.test(value)) {
                fail('Invalid integer.');
            }
            if (typeof value !== 'number' && typeof value !== 'string') {
                fail('Invalid integer.');
            }
            value = Number(value);
            if (!Number.isSafeInteger(value)) {
                fail('Integer is outside the exact supported range.');
            }
        }
        else if (column.type === 'real') {
            if (typeof value !== 'string' && typeof value !== 'number') {
                fail('Invalid decimal.');
            }
            value = Number(value);
            if (!Number.isFinite(value)) {
                fail('Invalid decimal.');
            }
        }
        else if (typeof value !== 'string' || value.includes('\0')) {
            fail('Invalid text value.');
        }
        result[name] = value;
    }
    return result;
}
export function tableOrder(tables: readonly string[] = MIGRATED_TABLES): string[] {
    const all = new Set(tables), done = new Set<string>(), pending = new Set<string>(), ordered: string[] = [];
    const visit = (t: string) => {
        if (done.has(t)) {
            return;
        }
        if (pending.has(t)) {
            fail('Cyclic table dependencies.');
        }
        pending.add(t);
        for (const f of Object.values(SCHEMA[t].foreignKeys)) {
            if (all.has(f.tableTo)) {
                visit(f.tableTo);
            }
        }
        pending.delete(t);
        done.add(t);
        ordered.push(t);
    };
    for (const t of tables) {
        visit(t);
    }
    return ordered;
}
export function primaryKey(table: string): string {
    const key = Object.values(SCHEMA[table]?.columns ?? {}).find(c => c.primaryKey)?.name;
    if (!key) {
        fail('Missing table primary key.');
    }
    return key;
}
function validateSource(s: Source) {
    if (s.version !== 1 || !isObject(s.tables) || !isObject(s.columns)) {
        fail('Unsupported source snapshot.');
    }
    timestamp(s.capturedAt);
    for (const t of SOURCE_TABLES) {
        if (!Array.isArray(s.tables[t]) || !isObject(s.columns[t]) || !Object.keys(s.columns[t]).length) {
            fail('Incomplete source snapshot.');
        }
        const known = new Set(sourceColumnNames(t));
        for (const c of Object.keys(s.columns[t])) {
            if (!known.has(c)) {
                fail('Source schema differs from the reviewed schema.');
            }
        }
        for (const row of s.tables[t]) {
            if (!isObject(row)) {
                fail('Invalid source row.');
            }
            for (const c of Object.keys(row)) {
                if (!Object.hasOwn(s.columns[t], c)) {
                    fail('Source row differs from its schema.');
                }
            }
        }
    }
    for (const t of Object.keys(s.tables)) {
        if (!SOURCE_TABLES.includes(t as never)) {
            fail('Unreviewed source table.');
        }
    }
}
function parsed(v: unknown): unknown {
    return typeof v === 'string' ? JSON.parse(v) : v;
}
function filterProduction(input: Tables) {
    const tables = structuredClone(input), removed: Record<string, Set<unknown>> = Object.fromEntries(SOURCE_TABLES.map(t => [t, new Set()])), customerIds = new Set(tables.customers.filter(c => typeof c.account_reference === 'string' && c.account_reference.startsWith('LOADTEST-')).map(c => c.id)), destinations = new Set(tables.customers.filter(c => customerIds.has(c.id)).flatMap(c => [c.email, c.phone, c.phone_e164]).filter(v => typeof v === 'string').map(v => String(v).trim().toLowerCase())), refs = new Set<string>();
    removed.customers = customerIds;
    const linked = (v: unknown, key = ''): boolean => {
        if (Array.isArray(v)) {
            return v.some(x => linked(x, key));
        }
        if (isObject(v)) {
            if ((key === 'customer' || key === 'client') && customerIds.has(v.id)) {
                return true;
            }
            return Object.entries(v).some(([k, x]) => linked(x, k));
        }
        if (['customer_id', 'customerId'].includes(key)) {
            return customerIds.has(v);
        }
        if (['order_id', 'orderId'].includes(key)) {
            return removed.orders.has(v);
        }
        if (['measurement_id', 'measurementId'].includes(key)) {
            return removed.customer_measurements.has(v);
        }
        return ['reference', 'orderReference', 'order_reference', 'orderReferences', 'order_references'].includes(key) && typeof v === 'string' && refs.has(v);
    };
    let changed = true;
    while (changed) {
        changed = false;
        for (const t of SOURCE_TABLES) {
            const rows = tables[t].filter(row => {
                const pk = primaryKey(t);
                let omit = removed[t].has(row[pk]);
                if (t === 'personal_access_tokens') {
                    omit ||= row.tokenable_type === 'App\\Models\\Customer' && customerIds.has(row.tokenable_id);
                }
                if (t === 'customer_sign_in_challenges') {
                    omit ||= destinations.has(String(row.destination).trim().toLowerCase());
                }
                for (const f of Object.values(SCHEMA[t].foreignKeys)) {
                    if (f.columnsFrom.length === 1 && removed[f.tableTo]?.has(row[f.columnsFrom[0]])) {
                        omit = true;
                    }
                }
                for (const [column, value] of Object.entries(row)) {
                    if (!(column === 'payload' && ['studio_catalogues', 'studio_catalogue_backups'].includes(t))) {
                        const data = (JSON_COLUMNS[t]?.includes(column)) ? parsed(value) : value;
                        if (linked(data, column)) {
                            omit = true;
                        }
                    }
                }
                if (omit) {
                    if (!removed[t].has(row[pk])) {
                        changed = true;
                        removed[t].add(row[pk]);
                        if (t === 'orders' && typeof row.reference === 'string') {
                            refs.add(row.reference);
                        }
                    }
                    return false;
                }
                return true;
            });
            tables[t] = rows;
        }
    }
    for (const t of ['studio_catalogues', 'studio_catalogue_backups']) {
        for (const row of tables[t]) {
            const payload = structuredClone(parsed(row.payload)) as Catalogue;
            if (!isObject(payload) || !isObject(payload.inventory) || !Array.isArray(payload.inventory.movements)) {
                fail('Invalid catalogue payload.');
            }
            // Laravel and M8 sale movements carry the order reference in note, not orderReference.
            payload.inventory.movements = payload.inventory.movements.filter(m => {
                if (linked(m)) return false;
                if (!isObject(m)) return true;
                if (m.reason === 'Sale' && typeof m.note === 'string' && refs.has(m.note)) return false;
                return !(typeof m.id === 'string' && m.id[36] === '-' && removed.studio_sales.has(m.id.slice(0,36)));
            });
            row.payload = payload;
        }
    }
    return tables;
}
export function splitCatalogue(row: Row): Tables {
    const catalogue = parsed(row.payload) as Catalogue;
    if (row.id !== 1 || !isObject(catalogue) || !isObject(catalogue.inventory) || !['products', 'variants', 'movements'].every(k => Array.isArray(catalogue.inventory[k as keyof Catalogue['inventory']])) || !Array.isArray(catalogue.collections)) {
        fail('Invalid catalogue singleton.');
    }
    const output: Tables = Object.fromEntries([...SPLIT_TABLES].map(t => [t, []]));
    const db = { prepare(sql: string) {
            return { bind(...args: unknown[]) {
                    const match = sql.match(/^INSERT INTO (\w+) \(([^)]+)\)/);
                    if (match) {
                        const [, table, names] = match, columns = names.split(',');
                        for (const values of JSON.parse(String(args[0])) as unknown[][]) {
                            output[table].push(Object.fromEntries(columns.map((c, i) => [c, values[i]])));
                        }
                    }
                    return { sql, args };
                } };
        } };
    const prepared = replaceStatements({ DB: db } as never, catalogue, 'offline-migration');
    output.studio_catalogues = [{ ...row, payload: prepared.payload, update_nonce: null }];
    output.catalogue_movements.forEach((r, i) => r.seq = i + 1);
    return output;
}
export function validateTables(tables: Tables) {
    const indexes = new Map<string, Set<unknown>>();
    for (const [table, rows] of Object.entries(tables)) {
        if (!SCHEMA[table] || !Array.isArray(rows)) {
            fail('Unknown target table.');
        }
        const key = primaryKey(table);
        indexes.set(table + '.' + key, new Set(rows.map(r => r[key])));
    }
    for (const [t, rows] of Object.entries(tables)) {
        if (!SCHEMA[t] || !Array.isArray(rows)) {
            fail('Unknown target table.');
        }
        const pk = primaryKey(t), seen = new Set();
        for (const row of rows) {
            if (Object.keys(row).length !== Object.keys(SCHEMA[t].columns).length) {
                fail('Incomplete row snapshot.');
            }
            convertRow(t, row);
            if (seen.has(row[pk])) {
                fail('Duplicate primary key.');
            }
            seen.add(row[pk]);
            for (const f of Object.values(SCHEMA[t].foreignKeys)) {
                if (f.columnsFrom.length !== 1) {
                    fail('Unsupported composite relationship.');
                }
                const value = row[f.columnsFrom[0]];
                if (value !== null && value !== undefined && !indexes.get(f.tableTo + '.' + f.columnsTo[0])?.has(value)) {
                    fail('Broken foreign-key relationship.');
                }
            }
        }
    }
    const users = new Set((tables.users ?? []).map(r => r.id)), customers = new Set((tables.customers ?? []).map(r => r.id));
    for (const r of tables.personal_access_tokens ?? []) {
        if (!(r.tokenable_type === 'App\\Models\\User' ? users : r.tokenable_type === 'App\\Models\\Customer' ? customers : new Set()).has(r.tokenable_id)) {
            fail('Unrecognized or missing token owner.');
        }
    }
}
export function prepareMigration(source: Source, options: {
    production?: boolean;
} = {}): Bundle {
    validateSource(source);
    const filtered = options.production ? filterProduction(source.tables) : structuredClone(source.tables), d1: Tables = Object.fromEntries(MIGRATED_TABLES.map(t => [t, []])), objects: Record<string, string> = {};
    for (const t of SOURCE_TABLES) {
        let rows = filtered[t];
        if (t === 'studio_catalogues') {
            if (rows.length > 1) {
                fail('Only the singleton catalogue is supported.');
            }
            if (rows.length) {
                const split = splitCatalogue(rows[0]);
                for (const [table, values] of Object.entries(split)) {
                    d1[table] = values.map(r => convertRow(table, r));
                }
            }
            continue;
        }
        if (t === 'studio_catalogue_backups') {
            rows = rows.map(r => {
                const payload = json(r.payload), key = 'catalogue-backups/migration-' + r.id + '-' + createHash('sha256').update(payload).digest('hex') + '.json';
                objects[key] = payload;
                const { payload: _, ...rest } = r;
                return { ...rest, payload_key: key };
            });
        }
        d1[t] = rows.map(r => convertRow(t, r));
    }
    const sequences: Record<string, number> = {};
    for (const t of SOURCE_TABLES) {
        const pk = primaryKey(t);
        if (SCHEMA[t].columns[pk].autoincrement) {
            sequences[t] = source.tables[t].reduce((maximum, r) => {
                const id = Number(r[pk]);
                if (!Number.isSafeInteger(id) || id < 1) {
                    fail('Unsafe source ID.');
                }
                return Math.max(maximum, id);
            }, 0);
        }
    }
    validateTables(d1);
    return { version: 1, sequences, cutoverAt: timestamp(source.capturedAt), production: options.production ?? false, source: structuredClone(source), d1, objects, excluded: Object.fromEntries(SOURCE_TABLES.map(t => [t, source.tables[t].length - filtered[t].length])) };
}
export async function joinCatalogue(tables: Tables): Promise<Catalogue | null> {
    const byId = new Map((tables.catalogue_colours ?? []).map(c => [c.id, c])), sort = (rows: Row[]) => [...rows].sort((a, b) => Number(a.sort_order ?? a.seq) - Number(b.sort_order ?? b.seq));
    const values = [tables.studio_catalogues ?? [], sort(tables.catalogue_products ?? []), sort(tables.catalogue_stock ?? []).map(s => ({ ...s, colour: byId.get(s.colour_id)?.colour, fabric: byId.get(s.colour_id)?.fabric })), sort(tables.catalogue_colours ?? []).filter(c => c.listed === 1), sort(tables.catalogue_collections ?? []), sort(tables.catalogue_movements ?? [])];
    const env = { DB: { prepare: (sql: string) => sql, batch: async () => values.map(results => ({ results })) } };
    return (await loadCatalogue(env as never))?.catalogue ?? null;
}
export function sqlLiteral(v: unknown): string {
    if (v === null) {
        return 'NULL';
    }
    if (typeof v === 'number') {
        if (!Number.isFinite(v)) {
            fail('Invalid SQL number.');
        }
        return String(v);
    }
    if (typeof v === 'string') {
        return `CAST(X'${Buffer.from(v).toString('hex')}' AS TEXT)`;
    }
    return fail('Unsupported SQL value.');
}
export function ident(name: string) {
    if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(name)) {
        fail('Invalid SQL identifier.');
    }
    return '"' + name + '"';
}
/** Each statement <90 KB, each file <=1 MB; large rows assemble from bounded private staging fragments. */
export function d1Batches(tables: Tables, sequences: Record<string, number> = {}): string[] {
    validateTables(tables);
    const statements: string[] = ['CREATE TABLE "__ny_m13_guard" (ok INTEGER NOT NULL CHECK(ok=1));'];
    for (const t of tableOrder()) {
        statements.push(`INSERT INTO "__ny_m13_guard" SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ${ident(t)}) THEN 1 ELSE 0 END;`);
    }
    statements.push('CREATE TABLE "__ny_m13_chunks" (token TEXT NOT NULL, part INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(token,part));');
    for (const t of tableOrder()) {
        for (const row of tables[t] ?? []) {
            const encoded = JSON.stringify(row);
            if (Buffer.byteLength(encoded) > MAX_ROW_BYTES || Object.values(row).reduce<number>((n, v) => n + (typeof v === 'string' ? Buffer.byteLength(v) : 8), 0) > MAX_ROW_BYTES) {
                fail('A row exceeds the conservative D1 row budget.');
            }
            const columns = Object.keys(row), prefix = `INSERT INTO ${ident(t)} (${columns.map(ident).join(',')}) `, sql = prefix + `VALUES (${columns.map(c => sqlLiteral(row[c])).join(',')});`;
            if (Buffer.byteLength(sql) <= MAX_SQL_BYTES) {
                statements.push(sql);
                continue;
            }
            const token = digest([t, row[primaryKey(t)]]);
            let chunk = '', bytes = 0, index = 0;
            const flush = () => {
                if (!chunk) {
                    return;
                }
                statements.push(`INSERT INTO "__ny_m13_chunks" VALUES ('${token}',${index++},${sqlLiteral(chunk)});`);
                chunk = '';
                bytes = 0;
            };
            for (const character of encoded) {
                const size = Buffer.byteLength(character);
                if (bytes + size > 30000) {
                    flush();
                }
                chunk += character;
                bytes += size;
            }
            flush();
            statements.push(prefix + `SELECT ${columns.map(c => `json_extract(payload,'$.${c}')`).join(',')} FROM (SELECT group_concat(payload,'') payload FROM (SELECT payload FROM "__ny_m13_chunks" WHERE token='${token}' ORDER BY part));`, `DELETE FROM "__ny_m13_chunks" WHERE token='${token}';`);
        }
    }
    for (const [table, maximum] of Object.entries(sequences)) {
        if (!SCHEMA[table]?.columns[primaryKey(table)].autoincrement || !Number.isSafeInteger(maximum) || maximum < 0) {
            fail('Invalid sequence baseline.');
        }
        statements.push(`DELETE FROM sqlite_sequence WHERE name='${table}';`, `INSERT INTO sqlite_sequence (name,seq) VALUES ('${table}',${maximum});`);
    }
    statements.push('INSERT INTO "__ny_m13_guard" SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check) THEN 1 ELSE 0 END;', 'DROP TABLE "__ny_m13_chunks";', 'DROP TABLE "__ny_m13_guard";');
    const files: string[] = [];
    let file = '';
    for (const s of statements) {
        if (Buffer.byteLength(s) > MAX_SQL_BYTES) {
            fail('An SQL statement exceeds the D1 budget.');
        }
        if (Buffer.byteLength(file) + Buffer.byteLength(s) + 1 > MAX_FILE_BYTES) {
            files.push(file);
            file = '';
        }
        file += s + '\n';
    }
    if (file) {
        files.push(file);
    }
    return files;
}
export function fingerprint(table: string, rows: Row[]) {
    const columns = SCHEMA[table].columns, key = primaryKey(table), ordered = [...rows].sort((a, b) => stable(a[key]).localeCompare(stable(b[key]))), money: Record<string, string> = {};
    for (const c of Object.keys(columns).filter(c => c.endsWith('_minor'))) {
        let sum = 0n;
        for (const r of rows) {
            if (r[c] !== null && r[c] !== undefined) {
                if (!Number.isSafeInteger(r[c])) {
                    fail('Unsafe money value.');
                }
                sum += BigInt(r[c] as number);
            }
        }
        money[c] = sum.toString();
    }
    const normal = ordered.map(row => Object.fromEntries(Object.entries(row).filter(([k]) => !(table === 'personal_access_tokens' && ['last_used_at', 'updated_at'].includes(k))).map(([k, v]) => [k, JSON_COLUMNS[table]?.includes(k) && v !== null ? parsed(v) : v])));
    return { count: rows.length, money, identity: digest(ordered.map(r => Object.fromEntries(Object.keys(r).filter(k => k === key || k === 'id' || k.endsWith('_id') || /reference|request_id|action_key|credential_id/.test(k)).map(k => [k, r[k]])))), rows: digest(normal) };
}
export function verifyTables(expected: Tables, actual: Tables) {
    const mismatches: string[] = [];
    const summaries: Record<string, unknown> = {};
    for (const t of MIGRATED_TABLES) {
        if (!Array.isArray(actual[t])) {
            mismatches.push(t);
            continue;
        }
        const a = fingerprint(t, expected[t] ?? []), b = fingerprint(t, actual[t]);
        summaries[t] = { expected: a, actual: b };
        if (stable(a) !== stable(b)) {
            mismatches.push(t);
        }
    }
    return { ok: !mismatches.length, mismatches, summaries };
}
export function compareOrders(a: unknown, b: unknown): string[] {
    const normalize = (v: unknown): unknown => {
        if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v)) {
            try {
                return timestamp(v);
            }
            catch {
                return v;
            }
        }
        if (Array.isArray(v)) {
            return v.map(normalize);
        }
        if (isObject(v)) {
            return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalize(x)]));
        }
        return v;
    };
    const diffs: string[] = [];
    const walk = (x: unknown, y: unknown, path: string) => {
        if (stable(x) === stable(y)) {
            return;
        }
        if (Array.isArray(x) && Array.isArray(y)) {
            if (x.length !== y.length) {
                diffs.push(path + '.length');
            }
            for (let i = 0; i < Math.min(x.length, y.length); i++) {
                walk(x[i], y[i], path + '.' + i);
            }
        }
        else if (isObject(x) && isObject(y)) {
            for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
                if (!Object.hasOwn(x, k) || !Object.hasOwn(y, k)) {
                    diffs.push(path + '.' + k);
                }
                else {
                    walk(x[k], y[k], path + '.' + k);
                }
            }
        }
        else {
            diffs.push(path);
        }
    };
    walk(normalize(a), normalize(b), '$');
    return diffs;
}
export function sampleOrders(rows: Row[], count = 20, rng: (max: number) => number = randomInt): Row[] {
    if (!Number.isInteger(count) || count < 1 || count > 1000) {
        fail('Choose 1 to 1000 API samples.');
    }
    const copy = [...rows];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = rng(i + 1);
        if (!Number.isInteger(j) || j < 0 || j > i) {
            fail('Invalid random source.');
        }
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, count);
}
export type Delta = Record<string, {
    upserts: Row[];
    deletes: unknown[];
}>;
function postgresRow(table: string, row: Row, columns: Record<string, string>): Row {
    const output: Row = {};
    for (const [c, type] of Object.entries(columns)) {
        if (!(c in row)) {
            fail('Rollback cannot represent a source column.');
        }
        let v = row[c];
        if (v !== null) {
            if (type === 'boolean') {
                v = v === 1 || v === true;
            }
            else if (type === 'json' || type === 'jsonb') {
                v = parsed(v);
            }
            else if (type.includes('timestamp')) {
                v = timestamp(v).replace('T', ' ').replace('Z', '+00:00');
            }
        }
        output[c] = v;
    }
    return output;
}
export async function rollbackChanges(bundle: Bundle, current: Tables, objects: Record<string, string>, since = bundle.cutoverAt): Promise<Delta> {
    if (timestamp(since) !== bundle.cutoverAt) {
        fail('Rollback must use this exact cut-over baseline.');
    }
    validateTables(current);
    for (const t of MIGRATED_TABLES) {
        if (!Array.isArray(current[t])) {
            fail('Incomplete D1 snapshot.');
        }
    }
    const target = structuredClone(current), catalogue = await joinCatalogue(target);
    if (target.studio_catalogues.length) {
        if (!catalogue) {
            fail('Missing split catalogue.');
        }
        target.studio_catalogues[0].payload = catalogue;
    }
    for (const row of target.studio_catalogue_backups) {
        const key = String(row.payload_key);
        if (!Object.hasOwn(objects, key)) {
            fail('A private catalogue backup object is missing.');
        }
        row.payload = parsed(objects[key]);
    }
    const delta: Delta = {};
    for (const t of SOURCE_TABLES) {
        const pk = primaryKey(t), before = new Map(bundle.d1[t].map(r => [r[pk], r])), after = new Map(current[t].map(r => [r[pk], r])), upserts: Row[] = [];
        for (const row of target[t]) {
            const original = before.get(row[pk]), actual = after.get(row[pk])!;
            if (!original && bundle.source.tables[t].some(r => r[pk] === row[pk])) {
                fail('Rollback ID collides with an omitted source row.');
            }
            let changed = !original || stable(original) !== stable(actual);
            if (t === 'studio_catalogues' && catalogue) {
                changed ||= stable(await joinCatalogue(bundle.d1)) !== stable(catalogue);
            }
            if (changed) {
                upserts.push(postgresRow(t, row, bundle.source.columns[t]));
            }
        }
        delta[t] = { upserts, deletes: [...before.keys()].filter(k => !after.has(k)) };
    }
    return delta;
}
/** A `json` column keeps its stored key order (catalogue visuals); a jsonb literal would reorder it. */
function pgLiteral(v: unknown, type: string): string {
    if (v === null) {
        return 'NULL';
    }
    if (type === 'boolean') {
        return v ? 'TRUE' : 'FALSE';
    }
    if (typeof v === 'number') {
        if (!Number.isFinite(v)) {
            fail('Invalid PostgreSQL number.');
        }
        return String(v);
    }
    const text = type === 'json' || type === 'jsonb' ? JSON.stringify(v) : String(v);
    if (text.includes('\0')) {
        fail('PostgreSQL text cannot contain NUL.');
    }
    return "'" + text.replace(/'/g, "''") + "'" + (type === 'json' || type === 'jsonb' ? '::' + type : '');
}
export function postgresRollbackSql(bundle: Bundle, delta: Delta): string {
    const sql = ['BEGIN;', 'SET LOCAL TIME ZONE \'UTC\';', 'SET LOCAL standard_conforming_strings=on;'];
    for (const t of SOURCE_TABLES) {
        const columns = bundle.source.columns[t], expected = bundle.source.tables[t], pk = primaryKey(t), payload = JSON.stringify(expected);
        if (payload.includes('\0')) {
            fail('Invalid PostgreSQL baseline.');
        }
        const ignored = t === 'personal_access_tokens' ? " - 'last_used_at' - 'updated_at'" : '', body = `BEGIN IF (SELECT COALESCE(jsonb_object_agg(${ident(pk)}::text,to_jsonb(t)${ignored}),'{}'::jsonb) FROM public.${ident(t)} t) <> (SELECT COALESCE(jsonb_object_agg(value->>'${pk}',value${ignored}),'{}'::jsonb) FROM jsonb_array_elements(${pgLiteral(expected, 'jsonb')})) THEN RAISE EXCEPTION 'Source changed since migration'; END IF; END;`;
        let tag = 'ny_m13';
        for (let i = 0; body.includes('$' + tag + '$'); i++) {
            tag = 'ny_m13_' + i;
        }
        const guard = `DO $${tag}$ ${body} $${tag}$;`;
        sql.push(`LOCK TABLE public.${ident(t)} IN SHARE ROW EXCLUSIVE MODE;`, guard);
        if (!Object.keys(columns).length) {
            fail('Missing rollback schema.');
        }
    }
    // Parent upserts precede child upserts; restrictive/unique conflicts abort this whole PostgreSQL transaction.
    for (const t of tableOrder(SOURCE_TABLES)) {
        const columns = bundle.source.columns[t], pk = primaryKey(t);
        for (const r of delta[t].upserts) {
            const keys = Object.keys(columns);
            sql.push(`INSERT INTO public.${ident(t)} (${keys.map(ident).join(',')}) VALUES (${keys.map(c => pgLiteral(r[c], columns[c])).join(',')}) ON CONFLICT (${ident(pk)}) DO UPDATE SET ${keys.filter(c => c !== pk).map(c => `${ident(c)}=EXCLUDED.${ident(c)}`).join(',')};`);
        }
    }
    for (const t of tableOrder(SOURCE_TABLES).reverse()) {
        const pk = primaryKey(t);
        for (const id of delta[t].deletes) {
            sql.push(`DELETE FROM public.${ident(t)} WHERE ${ident(pk)}=${pgLiteral(id, bundle.source.columns[t][pk])};`);
        }
    }
    for (const t of SOURCE_TABLES) {
        const pk = primaryKey(t);
        if (SCHEMA[t].columns[pk].autoincrement) {
            sql.push(`SELECT setval(pg_get_serial_sequence('public.${t}','${pk}'),GREATEST(COALESCE((SELECT MAX(${ident(pk)}) FROM public.${ident(t)}),0),1),EXISTS(SELECT 1 FROM public.${ident(t)}));`);
        }
    }
    sql.push('COMMIT;');
    return sql.join('\n') + '\n';
}
