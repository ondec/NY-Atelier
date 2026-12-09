// Staff customer records and fittings: a port of Laravel's DemoCustomerController.
import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { ApiError, ValidationError } from '../../http/errors';
import { phpBoolean, phpJson, type InputBag } from '../../http/laravel-input';
import { validateOrThrow, type RuleSet } from '../../http/laravel-validator';
import { email as rfcEmail } from '../public/validation';
import { normalizePhone } from '../customers/service';
import { MEASUREMENTS, PIECES, TEMPLATES } from './fittings';
import { clientName, extension, MEDIA_ROOT, MEDIA_TYPES, assertCompleteImages, sniff } from './media';

export const DEMO_CUSTOMER_NAME = 'Ama Mensah (demo)';
const PAGE = 50, MAX_PAGE = 100;
export const MAX_UPLOAD_BYTES = 60 * 1024 * 1024;
type CustomerRow = { id: number; name: string; email: string | null; phone: string | null; account_reference: string | null; phone_e164: string | null };
const fail = (field: string, message: string): never => { throw new ValidationError({ [field]: [message] }); };
const lower = (value: string) => value.toLowerCase();

export async function findCustomer(env: Env, raw: string): Promise<CustomerRow> {
  const row = await env.DB.prepare('SELECT id,name,email,phone,account_reference,phone_e164 FROM customers WHERE id=?').bind(Number(raw)).first<CustomerRow>();
  if (!row) throw new ApiError(404, `No query results for model [App\\Models\\Customer] ${raw}`);
  return row;
}

// ---- Directory and search ----
const escapeLike = (value: string) => value.replace(/[\\%_]/g, m => '\\' + m);
/** Every word must match a name, email, account ID or phone; a phone-only search is one number, ignoring formatting. */
export function searchClause(search: string): { sql: string; args: string[] } {
  const text = search.trim();
  const digits = text.replace(/\D+/g, '').replace(/^0+/, '');
  if (/^[\d\s+().-]+$/.test(text) && digits.length >= 3) {
    return { sql: "(phone_e164 LIKE ? OR LOWER(account_reference) LIKE ? ESCAPE '\\')", args: ['%' + digits + '%', '%' + escapeLike(lower(text)) + '%'] };
  }
  const words = lower(text).split(/\s+/).filter(Boolean);
  if (!words.length) return { sql: '1=1', args: [] };
  const one = "(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(email) LIKE ? ESCAPE '\\' OR LOWER(account_reference) LIKE ? ESCAPE '\\' OR LOWER(phone) LIKE ? ESCAPE '\\')";
  return { sql: words.map(() => one).join(' AND '), args: words.flatMap(word => Array(4).fill('%' + escapeLike(word) + '%')) };
}
export async function directory(env: Env, input: InputBag) {
  await validateOrThrow([
    ['q', ['nullable', 'string', 'max:100']],
    ['page', ['nullable', 'integer', 'min:1', 'max:10000']],
    ['per_page', ['nullable', 'integer', 'min:1', 'max:' + MAX_PAGE]],
  ], { data: input });
  const perPage = input.per_page == null ? PAGE : Math.trunc(Number(input.per_page));
  const page = input.page == null ? 1 : Math.trunc(Number(input.page));
  const where = searchClause(typeof input.q === 'string' ? input.q : '');
  const [count, rows] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS total FROM customers WHERE ${where.sql}`).bind(...where.args),
    // NOCASE keeps "ama" next to "Ama", like Postgres' collation in production.
    env.DB.prepare(`SELECT id,name,email,phone,account_reference FROM customers WHERE ${where.sql} ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?`).bind(...where.args, perPage, (page - 1) * perPage),
  ]);
  const total = (count.results[0] as { total: number }).total;
  return { customers: rows.results, total, page, per_page: perPage, has_more: page * perPage < total, fields: MEASUREMENTS, templates: TEMPLATES, pieces: PIECES };
}

// ---- One record ----
type MeasurementRow = { id: number; measured_on: string; notes: string | null; garment_type: string | null; recorded_unit: string; values: string; additional_measurements: string | null; pieces: string | null };
export async function record(env: Env, customer: CustomerRow) {
  const [measurements, files, orders] = await env.DB.batch([
    env.DB.prepare('SELECT id,measured_on,notes,garment_type,recorded_unit,"values",additional_measurements,pieces FROM customer_measurements WHERE customer_id=? ORDER BY measured_on DESC, id DESC').bind(customer.id),
    env.DB.prepare('SELECT f.id,f.measurement_id,f.name,f.mime_type,f.size FROM fitting_attachments f JOIN customer_measurements m ON m.id=f.measurement_id WHERE m.customer_id=? ORDER BY f.created_at, f.id').bind(customer.id),
    env.DB.prepare('SELECT reference,category,status,measurement_id FROM orders WHERE customer_id=? ORDER BY id DESC').bind(customer.id),
  ]);
  const byMeasurement = new Map<number, unknown[]>();
  for (const file of files.results as { id: string; measurement_id: number; name: string; mime_type: string; size: number }[]) {
    const list = byMeasurement.get(file.measurement_id) ?? [];
    list.push({ id: file.id, name: file.name, mime_type: file.mime_type, size: file.size });
    byMeasurement.set(file.measurement_id, list);
  }
  return {
    customer: { id: customer.id, name: customer.name, email: customer.email, phone: customer.phone, account_reference: customer.account_reference },
    measurements: (measurements.results as MeasurementRow[]).map(row => ({
      id: row.id, measured_on: row.measured_on, notes: row.notes, garment_type: row.garment_type, unit: 'cm', recorded_unit: row.recorded_unit,
      values: phpJson(JSON.parse(row.values)),
      additional_measurements: phpJson(JSON.parse(row.additional_measurements ?? '[]')),
      pieces: phpJson(JSON.parse(row.pieces ?? '[]')),
      attachments: byMeasurement.get(row.id) ?? [],
    })),
    orders: orders.results,
  };
}

// ---- Create and edit ----
type Duplicate = { message: string; duplicate: { id: number; name: string; phone: string | null; email: string | null }; field: 'email' | 'phone'; can_save_anyway: boolean };
async function duplicateOf(env: Env, customer: CustomerRow | null, data: InputBag, allowRepeatedPhone: boolean): Promise<Duplicate | null> {
  const self = customer?.id ?? null;
  const other = (where: string, value: string) => env.DB.prepare(`SELECT id,name,phone,email FROM customers WHERE ${where} AND (? IS NULL OR id<>?) ORDER BY id LIMIT 1`).bind(value, self, self).first<Duplicate['duplicate']>();
  const email = (data.email ?? null) as string | null;
  if (email !== null && email !== customer?.email) {
    const match = await other('LOWER(email)=?', email);
    if (match) return { message: `${match.name} already has this email address. Each email can belong to one customer.`, duplicate: match, field: 'email', can_save_anyway: false };
  }
  const phone = normalizePhone(typeof data.phone === 'string' ? data.phone : null);
  if (phone !== null && phone !== (customer?.phone_e164 ?? null) && !allowRepeatedPhone) {
    const match = await other('phone_e164=?', phone);
    if (match) return { message: `${match.name} already has this phone number. Open their record, or save anyway if this is a different person.`, duplicate: match, field: 'phone', can_save_anyway: true };
  }
  return null;
}
const CUSTOMER_FIELDS = ['name', 'email', 'phone', 'account_reference'] as const;
export async function save(env: Env, customer: CustomerRow | null, input: InputBag): Promise<{ status: 200 | 201 | 409; body: unknown }> {
  // Laravel lowercases the email before validating it; PHP treats "0" as empty here.
  if (typeof input.email === 'string') { const value = input.email.trim().toLowerCase(); input.email = value === '' || value === '0' ? null : value; }
  await validateOrThrow([
    ['name', ['required', 'string', 'max:150']],
    ['email', ['nullable', 'required_without:phone', { name: 'email', check: v => typeof v === 'string' && rfcEmail(v), message: 'The :attribute field must be a valid email address.' }, 'max:254']],
    ['phone', ['nullable', 'required_without:email', 'string', 'max:40', 'regex:/^[+\\d() .-]+$/', 'regex:/\\d/']],
    ['account_reference', ['nullable', 'string', 'max:100', { name: 'unique', check: async v => !(await env.DB.prepare('SELECT 1 FROM customers WHERE account_reference=? AND (? IS NULL OR id<>?)').bind(String(v), customer?.id ?? null, customer?.id ?? null).first()), message: 'The account reference has already been taken.' }]],
  ], { data: input });
  if (((customer?.name ?? null) === DEMO_CUSTOMER_NAME) !== (input.name === DEMO_CUSTOMER_NAME)) fail('name', 'The demo customer name is reserved.');
  const duplicate = await duplicateOf(env, customer, input, phpBoolean(input.allow_duplicate));
  if (duplicate) return { status: 409, body: duplicate };

  // Like Eloquent's fill(): only the fields sent are changed, and phone_e164 follows a changed phone.
  const changes: Record<string, unknown> = {};
  for (const field of CUSTOMER_FIELDS) if (Object.hasOwn(input, field) && (!customer || customer[field] !== input[field])) changes[field] = input[field];
  if (Object.hasOwn(changes, 'phone')) changes.phone_e164 = normalizePhone(changes.phone as string | null);
  // Email sign-in finds the account by this address, so a staff edit must not move a customer's sign-in identity.
  if (customer && Object.hasOwn(changes, 'email')) {
    const signsIn = await env.DB.prepare("SELECT 1 FROM customers c WHERE c.id=? AND (c.first_signed_in_at IS NOT NULL OR c.email_verified_at IS NOT NULL OR (c.password IS NOT NULL AND c.password<>'') OR EXISTS (SELECT 1 FROM passkeys WHERE user_id=c.id) OR EXISTS (SELECT 1 FROM personal_access_tokens WHERE tokenable_type='App\\Models\\Customer' AND tokenable_id=c.id))").bind(customer.id).first();
    if (signsIn) fail('email', 'This customer signs in with this email address, so only they can change it.');
  }
  try {
    if (!customer) {
      const now = isoUtc(), columns = [...Object.keys(changes), 'created_at', 'updated_at'];
      const row = await env.DB.prepare(`INSERT INTO customers (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')}) RETURNING id`).bind(...Object.values(changes), now, now).first<{ id: number }>();
      return { status: 201, body: { id: row!.id } };
    }
    if (Object.keys(changes).length) {
      await env.DB.prepare(`UPDATE customers SET ${Object.keys(changes).map(k => k + '=?').join(',')},updated_at=? WHERE id=?`).bind(...Object.values(changes), isoUtc(), customer.id).run();
    }
    return { status: 200, body: { id: customer.id } };
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) fail('email', 'This email or account ID is already on a customer record.');
    throw error;
  }
}

// ---- Fittings ----
const keys = Object.keys(MEASUREMENTS).join(',');
const reading = ['required', 'numeric', 'min:0.1', 'max:999', 'decimal:0,2'];
function measureRules(today: string): RuleSet {
  return [
    ['request_id', ['required', 'uuid']],
    ['garment_type', ['nullable', 'in:' + Object.keys(TEMPLATES).join(',')]],
    ['measured_on', ['required', 'date_format:Y-m-d', 'before_or_equal:' + today]],
    ['unit', ['sometimes', 'in:cm,in']],
    ['values', ['present', 'array:' + keys]],
    ['values.*', reading],
    ['additional_measurements', ['sometimes', 'array', 'list', 'max:30']],
    ['additional_measurements.*', ['required', 'array:label,value,group']],
    ['additional_measurements.*.label', ['required', 'string', 'max:80']],
    ['additional_measurements.*.value', reading],
    ['additional_measurements.*.group', ['nullable', 'string', 'max:80']],
    ['pieces', ['sometimes', 'array', 'list', 'max:6']],
    ['pieces.*', ['required', 'array:key,title,values']],
    ['pieces.*.key', ['required', 'string', 'in:' + Object.keys(PIECES).join(',')]],
    ['pieces.*.title', ['nullable', 'string', 'max:60']],
    ['pieces.*.values', ['present', 'array:' + keys]],
    ['pieces.*.values.*', reading],
    ['attachments', ['sometimes', 'array', 'list', 'max:6']],
    ['attachments.*', ['required', 'file', 'mimetypes:' + MEDIA_TYPES.join(','), 'max:20480']],
    ['notes', ['nullable', 'string', 'max:1000']],
  ];
}
const PAYLOAD_KEYS = ['request_id', 'garment_type', 'measured_on', 'unit', 'values', 'additional_measurements', 'pieces', 'notes'];
function depth(value: unknown): number {
  if (!value || typeof value !== 'object') return 1;
  return 1 + Math.max(0, ...Object.values(value).map(depth));
}
/** Multipart uploads send the fitting as a JSON "payload" field. Laravel merges it after input trimming, so it is used as sent. */
export function mergePayload(input: InputBag): InputBag {
  if (!Object.hasOwn(input, 'payload')) return input;
  let payload: unknown;
  try {
    if (typeof input.payload !== 'string') throw new Error('not text');
    payload = JSON.parse(input.payload);
    if (depth(payload) > 32) throw new Error('too deep');
  } catch { fail('payload', 'The fitting details could not be read.'); }
  if (!payload || typeof payload !== 'object') throw new ApiError(422, 'Choose valid fitting details.');
  const picked = Object.fromEntries(PAYLOAD_KEYS.filter(k => Object.hasOwn(payload as object, k)).map(k => [k, (payload as InputBag)[k]]));
  return { ...input, ...picked };
}

type Obj = Record<string, unknown>;
type Piece = { key: string; title?: unknown; values: Obj };
type Custom = { label: string; value: unknown; group?: unknown };
const asList = <T>(value: unknown): T[] => value && typeof value === 'object' ? Object.values(value as Obj) as T[] : [];
function checkPieces(pieces: Piece[], garmentType: string | null, custom: Custom[]) {
  const taken = (garmentType && TEMPLATES[garmentType]?.groups || []).map(group => lower(group.title));
  return pieces.map((piece, index) => {
    const title = (piece.key === 'custom' ? (typeof piece.title === 'string' ? piece.title : '') : PIECES[piece.key].title ?? '').trim();
    if (title === '') fail(`pieces.${index}.title`, 'Name the piece you are adding.');
    if (taken.includes(lower(title))) fail(`pieces.${index}.title`, `${title} is already part of this fitting.`);
    const allowed = piece.key === 'custom' ? [] : PIECES[piece.key].fields;
    if (Object.keys(piece.values).some(key => !allowed.includes(key))) fail(`pieces.${index}.values`, `Choose measurements that belong to the ${title}.`);
    const hasCustom = custom.some(row => lower(String(row.group ?? '').trim()) === lower(title));
    if (!Object.keys(piece.values).length && !hasCustom) fail(`pieces.${index}.values`, `Enter at least one measurement for the ${title}.`);
    taken.push(lower(title));
    return { key: piece.key, title, values: piece.values };
  });
}
const label = (key: string) => lower(MEASUREMENTS[key as keyof typeof MEASUREMENTS]);
/** PHP round(…, 4); inputs have at most two decimals, so the exact result has at most four. */
const round4 = (value: number) => Math.round(value * 1e4) / 1e4;
/** D1 JSON as PHP's json_encode writes it, so an empty set of readings stays "[]". */
const store = (value: unknown) => JSON.stringify(phpJson(value));

export async function measure(env: Env, customer: CustomerRow, raw: InputBag): Promise<{ id: number }> {
  const input = mergePayload(raw);
  await validateOrThrow(measureRules(isoUtc().slice(0, 10)), { data: input, sniff }); // Africa/Accra is UTC+0.
  const custom = asList<Custom>(input.additional_measurements).map(row => ({ ...row }));
  const values = input.values as Obj;
  const pieces = checkPieces(asList<Piece>(input.pieces), (input.garment_type ?? null) as string | null, custom);
  if (Object.keys(values).length + custom.length + pieces.length === 0) fail('values', 'Enter at least one measurement.');
  // Labels must be distinct within each piece; the same reading (e.g. Neck) may appear on a jacket and a shirt.
  const titles = pieces.map(piece => lower(piece.title));
  const labels = Object.keys(values).map(label);
  const pieceLabels = new Map(pieces.map(piece => [lower(piece.title), Object.keys(piece.values).map(label)]));
  custom.forEach((row, index) => {
    row.label = row.label.trim();
    const group = lower(String(row.group ?? '').trim());
    const taken = titles.includes(group) ? pieceLabels.get(group)! : labels;
    if (row.label === '' || taken.includes(lower(row.label))) fail(`additional_measurements.${index}.label`, 'Give each additional measurement a distinct label.');
    taken.push(lower(row.label));
  });
  const files = asList<File>(input.attachments);
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_UPLOAD_BYTES) fail('attachments', 'Keep the photos and videos under 60 MB in total.');

  // Keep a single centimetre source for Office and order consumers. Weight is never converted.
  const unit = (input.unit ?? 'cm') as string;
  const convert = (value: unknown) => round4(Number(value) * (unit === 'in' ? 2.54 : 1));
  const stored = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, key === 'weight' ? Number(value) : convert(value)]));
  const extra = custom.map(row => ({ ...row, value: convert(row.value) }));
  const sections = pieces.map(piece => ({ ...piece, values: Object.fromEntries(Object.entries(piece.values).map(([key, value]) => [key, convert(value)])) }));
  const requestId = input.request_id as string;

  const settle = (row: { id: number; customer_id: number } | null) => {
    if (!row) throw new ApiError(404, `No query results for model [App\\Models\\Customer] ${customer.id}`);
    if (row.customer_id !== customer.id) throw new ApiError(409, 'This fitting request is already associated with another customer.');
    return { id: row.id };
  };
  // A retried request returns the fitting it already saved, without storing its files again.
  const existing = await env.DB.prepare('SELECT id,customer_id FROM customer_measurements WHERE request_id=?').bind(requestId).first<{ id: number; customer_id: number }>();
  if (existing) return settle(existing);

  // Files go to R2 first; the database rows then appear together in one atomic batch, or not at all.
  await assertCompleteImages(files);
  const uploads: { id: string; path: string; name: string; mime: string; size: number }[] = [];
  const nonce = crypto.randomUUID(), now = isoUtc();
  try {
    for (const file of files) {
      const id = crypto.randomUUID(), mime = (await sniff(file))!;
      const path = `${customer.id}/${requestId}/${id}.${extension(mime)}`;
      await env.MEDIA.put(MEDIA_ROOT + path, file, { httpMetadata: { contentType: mime } });
      uploads.push({ id, path, name: clientName(file.name), mime, size: file.size });
    }
    const result = await env.DB.batch([
      env.DB.prepare(`INSERT INTO customer_measurements (request_id,customer_id,measured_on,"values",garment_type,recorded_unit,additional_measurements,pieces,notes,created_at,updated_at,create_nonce)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM customers WHERE id=?) ON CONFLICT(request_id) DO NOTHING`)
        .bind(requestId, customer.id, input.measured_on, store(stored), input.garment_type ?? null, unit, store(extra), store(sections), input.notes ?? null, now, now, nonce, customer.id),
      ...uploads.map(file => env.DB.prepare('INSERT INTO fitting_attachments (id,measurement_id,path,name,mime_type,size,created_at,updated_at) SELECT ?,id,?,?,?,?,?,? FROM customer_measurements WHERE request_id=? AND create_nonce=?')
        .bind(file.id, file.path, file.name, file.mime, file.size, now, now, requestId, nonce)),
      env.DB.prepare('SELECT id,customer_id,create_nonce FROM customer_measurements WHERE request_id=?').bind(requestId),
    ]);
    const row = result[result.length - 1].results[0] as { id: number; customer_id: number; create_nonce: string | null } | undefined;
    if (row?.create_nonce !== nonce) await removeUploads(env, uploads);
    return settle(row ?? null);
  } catch (error) {
    await removeUploads(env, uploads);
    throw error;
  }
}
async function removeUploads(env: Env, uploads: { path: string }[]) {
  if (uploads.length) await env.MEDIA.delete(uploads.map(file => MEDIA_ROOT + file.path)).catch(() => undefined);
}

export async function attachmentFile(env: Env, customer: CustomerRow, measurement: string, attachment: string) {
  const file = await env.DB.prepare('SELECT f.path,f.mime_type FROM fitting_attachments f JOIN customer_measurements m ON m.id=f.measurement_id WHERE f.id=? AND f.measurement_id=? AND m.customer_id=?')
    .bind(attachment, Number(measurement), customer.id).first<{ path: string; mime_type: string }>();
  if (!file) throw new ApiError(404, '');
  return file;
}
