// NY Studio sales (StudioSales and DemoStudioSaleController): the price check, recording a paid sale, and the list.
// A sale is one D1 batch: it takes the catalogue revision the till reviewed, takes the stock with
// "quantity >= sold" guards, and creates the order, its history, the receipt and the stock movements together.
// If anything changed first, nothing is written. Stock can never go below zero.
import { queueReceipt } from '../../mail/receipt';
import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { sha256 } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { phpIntval, phpJsonEncode, phpTruthy, type InputBag } from '../../http/laravel-input';
import { validateOrThrow, type Rule, type RuleSet } from '../../http/laravel-validator';
import { fail, isUnique, nextReference } from '../orders/service';
import type { Viewer } from '../orders/workflow';
import { isObj, notReady, OWNED, type Obj } from './catalogue';

const STOCK_CHANGED = 'Stock changed. Review the selected garments and quantities.';
const PRICES_CHANGED = 'Prices or stock changed. Review the sale again before recording payment.';
const ALREADY_RECORDED = 'This payment or checkout is already recorded. Review the original receipt before trying again.';
const parse = (text: unknown) => typeof text === 'string' ? JSON.parse(text) as unknown : null;
/** Carbon's toIso8601String in UTC. */
const iso8601 = (value: string) => value.replace(/\.\d{3}Z$/, '+00:00');
/** PHP number_format($value, 2). */
function money(minor: number) {
  const [whole, cents] = (minor / 100).toFixed(2).split('.');
  return whole.replace(/\B(?=(\d{3})+$)/g, ',') + '.' + cents;
}
/** Laravel's filled(): null and blank text are not filled. */
const filled = (value: unknown) => value !== null && value !== undefined && !(typeof value === 'string' && value.trim() === '') && !(Array.isArray(value) && !value.length);
/** PHP array_filter without a callback: drops '', '0', 0, null and false. */
const present = (parts: unknown[]) => parts.filter(part => part !== null && part !== undefined && part !== '' && part !== '0' && part !== 0 && part !== false);

const exists = (env: Env): Rule => ({
  name: 'exists', message: 'The selected :attribute is invalid.',
  check: async (value: unknown) => !!await env.DB.prepare('SELECT 1 FROM customers WHERE id=?').bind(phpIntval(value)).first(),
});
const lineRules = (env: Env): RuleSet => [
  ['customer_id', ['required', 'integer', exists(env)]],
  ['lines', ['required', 'array', 'list', 'min:1', 'max:50']],
  ['lines.*', ['required', 'array:variantId,quantity,alteration']],
  ['lines.*.alteration', ['nullable', 'string', 'max:1000']],
  ['lines.*.variantId', ['required', 'string', 'max:150', 'distinct']],
  ['lines.*.quantity', ['required', 'integer', 'min:1', 'max:100']],
];
const STORE_RULES: RuleSet = [
  ['request_id', ['required', 'uuid']], ['revision', ['required', 'integer', 'min:1']],
  ['total_minor', ['required', 'integer', 'min:1', 'max:99999999999']],
  ['payment_method', ['required', 'in:cash,mobile-money,card,bank-transfer']],
  ['payment_reference', ['nullable', 'required_unless:payment_method,cash', 'string', 'min:3', 'max:100']],
  ['tendered_minor', ['required_if:payment_method,cash', 'nullable', 'integer', 'min:0', 'max:99999999999']],
  ['payment_confirmed', ['required', 'accepted']],
  ['handover', ['required', 'in:take-away,collection,delivery']],
  ['handover_confirmed', ['nullable', 'boolean']],
  ['instructions', ['nullable', 'required_if:handover,delivery', 'string', 'max:1000']],
];
/** Laravel's validated(): the ruled top-level keys that were sent, in rule order. */
const validated = (rules: RuleSet, input: InputBag) =>
  Object.fromEntries(rules.map(([key]) => key).filter(key => !key.includes('.') && Object.hasOwn(input, key)).map(key => [key, input[key]])) as InputBag;
const linesOf = (data: InputBag) => (Array.isArray(data.lines) ? data.lines : Object.values(data.lines as Obj)) as Obj[];

type Line = { variantId: string; name: string; colour: unknown; fabric: unknown; size: unknown; sku: unknown; quantity: number; unit_minor: number; total_minor: number; photo: unknown };
type Quote = { lines: Line[]; total_minor: number; currency: 'GHS'; revision: number };

/** StudioSales::quote: today's prices and stock for the basket, or "Stock changed". Also returns each row's version. */
async function priced(env: Env, data: InputBag): Promise<{ quote: Quote; versions: Map<string, number> }> {
  const requested = linesOf(data);
  const ids = requested.map(line => String(line.variantId));
  // One batch is one consistent read: the revision and the stock it describes.
  const [head, stock] = await env.DB.batch([env.DB.prepare('SELECT revision FROM studio_catalogues WHERE id=1'), env.DB.prepare(`SELECT s.id,s.quantity,s.stock_verified,s.version,s.size,s.sku,s.payload,c.colour AS c_colour,c.fabric AS c_fabric,c.listed,c.payload AS visual,
      p.name,p.price_minor,p.payload AS product FROM catalogue_stock s JOIN catalogue_products p ON p.id=s.product_id JOIN catalogue_colours c ON c.id=s.colour_id
      WHERE s.id IN (${ids.map(() => '?').join(',')})`).bind(...ids)]);
  const revision = (head.results[0] as { revision: number } | undefined)?.revision;
  if (revision === undefined) throw notReady();
  const rows = stock.results as Obj[];
  const byId = new Map(rows.map(row => [String(row.id), row]));
  const lines: Line[] = [], versions = new Map<string, number>();
  for (const line of requested) {
    const row = byId.get(String(line.variantId)), quantity = Number(line.quantity);
    if (!row || !row.stock_verified || Number(row.quantity) < quantity) fail('lines', STOCK_CHANGED);
    const stored = parse(row!.payload), variant = isObj(stored) ? stored : { colour: row!.c_colour, fabric: row!.c_fabric || null, size: row!.size, sku: row!.sku };
    const product = (parse(row!.product) ?? {}) as Obj, visual = (row!.listed ? parse(row!.visual) ?? {} : {}) as Obj;
    const first = (list: unknown) => Array.isArray(list) ? list[0] : isObj(list) ? list['0'] : undefined;
    const price = Number(row!.price_minor);
    lines.push({
      variantId: String(row!.id), name: String(row!.name), colour: variant.colour, fabric: variant.fabric ?? '', size: variant.size, sku: variant.sku,
      quantity: line.quantity as number, unit_minor: price, total_minor: price * quantity,
      photo: first(visual.gallery) ?? visual.photo ?? first(product.gallery) ?? product.photo ?? null,
    });
    versions.set(String(row!.id), Number(row!.version));
  }
  const total = lines.reduce((sum, line) => sum + line.total_minor, 0);
  if (total <= 0) fail('lines', 'Every sale must have a positive total. Review the garment prices.');
  return { quote: { lines, total_minor: total, currency: 'GHS', revision }, versions };
}
const revisionNow = async (env: Env) => (await env.DB.prepare('SELECT revision FROM studio_catalogues WHERE id=1').first<{ revision: number }>())?.revision ?? null;

/** POST /studio/sales/quote. */
export async function quote(env: Env, input: InputBag): Promise<Quote> {
  const rules = lineRules(env);
  await validateOrThrow(rules, { data: input });
  return (await priced(env, validated(rules, input))).quote;
}

/** The alteration brief for production, one line per basket item that needs adjusting. */
function alterations(requested: Obj[], lines: Line[]): string | null {
  const notes = new Map(requested.filter(line => filled(line.alteration)).map(line => [String(line.variantId), String(line.alteration).trim()]));
  const brief = lines.filter(line => notes.has(line.variantId))
    .map(line => present([line.name, line.colour, line.fabric, 'Size ' + String(line.size)]).join(' · ') + ': ' + notes.get(line.variantId));
  return brief.length ? brief.join('\n') : null;
}

type Saved = { receipt: unknown; replayed: boolean };
async function replay(env: Env, id: string, hash: string): Promise<Saved | null> {
  const existing = await env.DB.prepare('SELECT request_hash,receipt FROM studio_sales WHERE id=?').bind(id).first<{ request_hash: string; receipt: string }>();
  if (!existing) return null;
  if (existing.request_hash !== hash) throw new ApiError(409, 'This checkout was already used for different details. Review the recorded receipt.');
  return { receipt: parse(existing.receipt), replayed: true };
}

/** POST /studio/sales: records a paid sale once; the same checkout again returns the same receipt. */
export async function store(env: Env, viewer: Viewer, input: InputBag): Promise<{ body: Saved; status: 200 | 201 }> {
  const rules = [...lineRules(env), ...STORE_RULES];
  await validateOrThrow(rules, { data: input });
  const data = validated(rules, input), requested = linesOf(data);
  const altering = requested.some(line => filled(line.alteration));
  if (altering && data.handover === 'take-away') fail('handover', 'A piece that needs altering can’t be taken away today. Choose collection or delivery.');
  if (data.handover === 'take-away' && !phpTruthy(data.handover_confirmed)) fail('handover_confirmed', 'Confirm the garments were checked and handed to the customer.');
  const requestId = String(data.request_id), hash = await sha256(phpJsonEncode([viewer.id, data]));

  for (let attempt = 0; attempt < 5; attempt++) {
    if (await revisionNow(env) === null) throw notReady();
    const earlier = await replay(env, requestId, hash);
    if (earlier) return { body: earlier, status: 200 };
    const { quote: priced_, versions } = await priced(env, data);
    const revision = priced_.revision;
    if (priced_.revision !== data.revision || priced_.total_minor !== data.total_minor) throw new ApiError(409, PRICES_CHANGED);
    const cash = data.payment_method === 'cash';
    if (cash && Number(data.tendered_minor) < priced_.total_minor) fail('tendered_minor', 'Cash received must cover the total.');
    const reference = cash ? null : String(data.payment_reference).trim().toUpperCase();
    if (reference && await env.DB.prepare('SELECT 1 FROM studio_sales WHERE payment_method=? AND payment_reference=?').bind(data.payment_method, reference).first()) {
      throw new ApiError(409, 'This payment reference is already recorded. Check the original receipt.');
    }
    const customer = await env.DB.prepare('SELECT id,name FROM customers WHERE id=?').bind(phpIntval(data.customer_id)).first<{ id: number; name: string }>();
    if (!customer) throw new ApiError(404, `No query results for model [App\\Models\\Customer] ${phpIntval(data.customer_id)}`);
    const actor = (await env.DB.prepare('SELECT id,name,staff_role FROM users WHERE id=?').bind(viewer.id).first<{ id: number; name: string; staff_role: string }>())!;

    const now = isoUtc(), nonce = crypto.randomUUID(), collected = data.handover === 'take-away';
    const orderReference = await nextReference(env, 'Ready-to-Wear');
    const brief = alterations(requested, priced_.lines);
    const status = collected ? 'Collected' : 'Order created';
    const order: Record<string, unknown> = {
      reference: orderReference, request_id: requestId, customer_id: customer.id, source: 'studio',
      store: viewer.role === 'receptionist' && viewer.location ? viewer.location : 'rtw_store',
      // A piece that needs adjusting turns the whole sale into an alteration; the sale stays recorded as Ready-to-Wear.
      category: brief ? 'Alterations' : 'Ready-to-Wear', original_category: brief ? 'Ready-to-Wear' : null,
      specifications: brief, created_by_id: actor.id, status, workflow_stage: collected ? 'collected' : 'received', workflow_version: 1, payment_status: 'Paid',
      fulfilment_method: data.handover === 'delivery' ? 'Delivery' : 'Collection', fulfilment_status: collected ? 'Collected' : 'To be arranged',
      handover_instructions: data.instructions ?? null, completed_at: collected ? now : null, created_at: now, updated_at: now, update_nonce: nonce,
    };
    const tendered = cash ? Number(data.tendered_minor) : priced_.total_minor;
    const receipt = {
      ...priced_, staff: { id: actor.id, name: actor.name, role: actor.staff_role }, id: requestId, reference: orderReference, customer: { id: customer.id, name: customer.name },
      payment_method: data.payment_method, payment_reference: reference, tendered_minor: tendered, change_minor: tendered - priced_.total_minor,
      handover: data.handover, instructions: data.instructions ?? null, paid_at: iso8601(now), status: 'Paid', alteration: brief,
    };
    const owner = 'FROM orders WHERE request_id=? AND update_nonce=?';
    const event = (title: string, stage: string | null, type: string, explanation: string, visible = true) =>
      env.DB.prepare(`INSERT INTO order_events (order_id,title,stage_key,action_type,explanation,occurred_at,client_visible,created_at,updated_at) SELECT id,?,?,?,?,?,?,?,? ${owner}`)
        .bind(title, stage, type, explanation, now, visible ? 1 : 0, now, now, requestId, nonce);
    const columns = Object.keys(order);
    const sold = priced_.lines;
    try {
      const results = await env.DB.batch([
        // Takes the catalogue at the revision the till reviewed; everything below runs only if this did.
        env.DB.prepare('UPDATE studio_catalogues SET revision=revision+1,update_nonce=?,updated_at=? WHERE id=1 AND revision=?').bind(nonce, now, revision),
        ...sold.map(line => env.DB.prepare(`UPDATE catalogue_stock SET quantity=quantity-?,version=version+1 WHERE id=? AND quantity>=? AND stock_verified=1 AND ${OWNED}`)
          .bind(line.quantity, line.variantId, line.quantity, nonce)),
        // If any decrement did not apply, this writes invalid JSON, the CHECK fails and the whole batch is undone.
        env.DB.prepare(`INSERT INTO catalogue_movements (payload) SELECT 'stock-not-taken' WHERE ${OWNED} AND NOT (${sold.map(() => 'EXISTS (SELECT 1 FROM catalogue_stock WHERE id=? AND version=?)').join(' AND ')})`)
          .bind(nonce, ...sold.flatMap(line => [line.variantId, versions.get(line.variantId)! + 1])),
        env.DB.prepare(`INSERT INTO orders (${columns.map(c => `"${c}"`).join(',')}) SELECT ${columns.map(() => '?').join(',')} WHERE ${OWNED}`).bind(...Object.values(order), nonce),
        ...sold.map((line, index) => env.DB.prepare(`INSERT INTO order_items (order_id,garment_name,status,sort_order,completed_at,created_at,updated_at) SELECT id,?,?,?,?,?,? ${owner}`)
          .bind(Array.from(present([line.name, line.colour, line.fabric, 'Size ' + String(line.size), 'Qty ' + String(line.quantity)]).join(' · ')).slice(0, 255).join(''),
            status, index, collected ? now : null, now, now, requestId, nonce)),
        event('Order created', 'received', 'created', 'Purchased at NY Studio.'),
        event('Payment recorded', null, 'payment', `Paid GHS ${money(priced_.total_minor)} by ${String(data.payment_method).replace(/-/g, ' ')}.`),
        ...(brief ? [event('Needs alteration', null, 'note', `${brief} (${actor.name})`, false)] : []),
        ...(collected ? [event('Collected', 'collected', 'advance', `Staff confirmed the garments were checked and handed to ${customer.name} at NY Studio.`)] : []),
        env.DB.prepare(`INSERT INTO studio_sales (id,order_id,recorded_by,request_hash,payment_method,payment_reference,total_minor,receipt,created_at,updated_at)
          SELECT ?,id,?,?,?,?,?,?,?,? ${owner}`).bind(requestId, actor.id, hash, data.payment_method, reference, priced_.total_minor, JSON.stringify(receipt), now, now, requestId, nonce),
        ...sold.map(line => env.DB.prepare(`INSERT INTO catalogue_movements (payload) SELECT ? ${owner}`).bind(JSON.stringify({
          id: `${requestId}-${line.variantId}`, variantId: line.variantId, change: -line.quantity, reason: 'Sale', note: orderReference, occurredAt: iso8601(now),
        }), requestId, nonce)),
      ]);
      if (results[0].meta.changes === 1) {
        await queueReceipt(env, { type: 'sale.receipt', id: 'sale-receipt-' + requestId, saleId: requestId });
        return { body: { receipt, replayed: false }, status: 201 };
      }
      // Another sale or catalogue save came first: the same checkout may have been recorded, otherwise review again.
      const raced = await replay(env, requestId, hash);
      if (raced) return { body: raced, status: 200 };
      throw new ApiError(409, PRICES_CHANGED);
    } catch (error) {
      if (isUnique(error, 'orders.reference')) continue;
      if (error instanceof Error && error.message.includes('CHECK constraint failed') && error.message.includes('catalogue_movements')) throw new ApiError(409, PRICES_CHANGED);
      if (isUnique(error, 'studio_sales') || isUnique(error, 'orders.request_id')) {
        const raced = await replay(env, requestId, hash);
        if (raced) return { body: raced, status: 200 };
        throw new ApiError(409, ALREADY_RECORDED);
      }
      throw error;
    }
  }
  throw new ApiError(503, 'Service Unavailable');
}

const PAGE = 20;
/** GET /studio/sales: receipts, newest first, searchable by order reference, customer or payment reference. */
export async function index(env: Env, input: InputBag) {
  await validateOrThrow([['page', ['sometimes', 'integer', 'min:1']], ['search', ['nullable', 'string', 'max:150']]], { data: input });
  const page = input.page === undefined || input.page === null ? 1 : phpIntval(input.page);
  const search = typeof input.search === 'string' && input.search !== '' ? input.search : null;
  const needle = search === null ? null : '%' + search.toLowerCase().replace(/[\\%_]/g, c => '\\' + c) + '%';
  const where = needle === null ? '' : "WHERE LOWER(o.reference) LIKE ?1 ESCAPE '\\' OR LOWER(c.name) LIKE ?1 ESCAPE '\\' OR LOWER(s.payment_reference) LIKE ?1 ESCAPE '\\'";
  const from = `FROM studio_sales s JOIN orders o ON o.id=s.order_id JOIN customers c ON c.id=o.customer_id ${where}`;
  const binds = needle === null ? [] : [needle];
  const [counted, rows] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS total ${from}`).bind(...binds),
    env.DB.prepare(`SELECT s.receipt ${from} ORDER BY julianday(s.created_at) DESC, s.id DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`).bind(...binds),
  ]);
  const total = Number((counted.results[0] as { total: number }).total);
  return { sales: (rows.results as { receipt: string }[]).map(row => parse(row.receipt)), page, pages: Math.max(1, Math.ceil(total / PAGE)), total };
}

/** GET /studio/sales/{id}: one receipt, exactly as recorded. */
export async function show(env: Env, id: string) {
  const sale = await env.DB.prepare('SELECT receipt FROM studio_sales WHERE id=?').bind(id).first<{ receipt: string }>();
  if (!sale) throw new ApiError(404, 'No completed sale was found for this checkout.');
  return { receipt: parse(sale.receipt) };
}
