import { env } from 'cloudflare:test';
import { vi } from 'vitest';
import type { Env, NotifyMessage } from '../../src/env';
import app from '../../src/index';
import { consumeNotifications } from '../../src/notify/consumer';
import { DEMO_CUSTOMER_NAME } from '../../src/modules/records/service';
import { account, config as staffConfig, password, token } from '../staff/helpers';

export const MAIL = { MICROSOFT_GRAPH_TENANT_ID: 'tenant', MICROSOFT_GRAPH_CLIENT_ID: 'client', MICROSOFT_GRAPH_CLIENT_SECRET: 'graph-test-secret', MICROSOFT_GRAPH_SENDER: 'mail@example.test' };
export function config(extra: Partial<Env> = {}): Env { return { ...staffConfig(), NY_DEMO_API_ENABLED: 'true', ...extra } as Env; }
/** Email order updates switched on with a delivering mailer, as Laravel's tests set mail.default to smtp. */
export const emailOn = (extra: Partial<Env> = {}) => config({ ORDER_UPDATE_EMAIL_ENABLED: 'true', MAIL_MAILER: 'microsoft-graph', ...MAIL, ...extra });
export const queued = (c: Env) => vi.mocked(c.NOTIFY.send).mock.calls.map(call => call[0] as NotifyMessage & Record<string, unknown>);
export const batched = (c: Env) => vi.mocked(c.NOTIFY.sendBatch).mock.calls.flatMap(call => (call[0] as { body: NotifyMessage & Record<string, unknown> }[]).map(m => m.body));

// Route limits key on the staff user's ID; random IDs keep tests from sharing a minute's allowance.
const freshId = () => 100000 + Math.floor(Math.random() * 1e9);
export async function staffToken(c: Env, role: string | null = 'owner', fields: Record<string, unknown> = {}, abilities = ['staff']) {
  const user = await account(c, role, true, { id: freshId(), ...fields });
  return { ...user, token: await token(user.id, abilities) };
}
export async function insert(table: string, values: Record<string, unknown>): Promise<number> {
  const row = await env.DB.prepare(`INSERT INTO ${table} (${Object.keys(values).map(k => `"${k}"`).join(',')}) VALUES (${Object.keys(values).map(() => '?').join(',')}) RETURNING id`)
    .bind(...Object.values(values)).first<{ id: number }>();
  return row!.id;
}
export const now = () => new Date().toISOString();
export const customer = (fields: Record<string, unknown> = {}) => insert('customers', { name: 'Customer ' + crypto.randomUUID().slice(0, 8), created_at: now(), updated_at: now(), ...fields });
export const demoCustomer = (fields: Record<string, unknown> = {}) => customer({ name: DEMO_CUSTOMER_NAME, ...fields });
export async function fitting(customerId: number) {
  return insert('customer_measurements', { request_id: crypto.randomUUID(), customer_id: customerId, measured_on: '2026-11-01', values: '{"chest":100}', additional_measurements: '[]', recorded_unit: 'cm', created_at: now(), updated_at: now() });
}
export async function consultation(status = 'confirmed', fields: Record<string, unknown> = {}) {
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO consultations (id,method,purpose,"preferredDate","preferredTime",status,"confirmedDate","confirmedTime",version) VALUES (?,?,?,?,?,?,?,?,1)')
    .bind(id, 'virtual', 'Custom clothing', '2026-12-10', '10:00', status, status === 'confirmed' ? '2026-12-10' : null, status === 'confirmed' ? '10:00' : null).run();
  if (Object.keys(fields).length) await env.DB.prepare(`UPDATE consultations SET ${Object.keys(fields).map(k => `"${k}"=?`).join(',')} WHERE id=?`).bind(...Object.values(fields), id).run();
  return id;
}
/** DemoOrderWorkflowTest::order: a received order with one garment and its created event. */
export async function order(fields: Record<string, unknown> = {}, customerId?: number) {
  const owner = customerId ?? await demoCustomer();
  const id = await insert('orders', { customer_id: owner, reference: 'NY-TEST-1', category: 'Ready-to-Wear', status: 'Order received', workflow_stage: 'received', fulfilment_method: 'Collection', created_at: now(), updated_at: now(), ...fields });
  await insert('order_items', { order_id: id, garment_name: 'Test garment', status: 'Order received', created_at: now(), updated_at: now() });
  await insert('order_events', { order_id: id, title: 'Order received', stage_key: 'received', action_type: 'created', occurred_at: now(), created_at: now(), updated_at: now() });
  return { id, customerId: owner, reference: String(fields.reference ?? 'NY-TEST-1') };
}
export const orderRow = (reference = 'NY-TEST-1') => env.DB.prepare('SELECT * FROM orders WHERE reference=?').bind(reference).first<Record<string, unknown>>();
export const items = (orderId: number) => env.DB.prepare('SELECT * FROM order_items WHERE order_id=? ORDER BY id').bind(orderId).all<Record<string, unknown>>().then(r => r.results);
export const events = (orderId?: number) => (orderId === undefined ? env.DB.prepare('SELECT * FROM order_events ORDER BY id') : env.DB.prepare('SELECT * FROM order_events WHERE order_id=? ORDER BY id').bind(orderId)).all<Record<string, unknown>>().then(r => r.results);

type Options = { config?: Env; token?: string; method?: string; json?: unknown; form?: FormData; query?: Record<string, string>; headers?: Record<string, string> };
export async function api(path: string, options: Options = {}) {
  const url = '/api' + path + (options.query ? '?' + new URLSearchParams(options.query) : '');
  const headers: Record<string, string> = { Accept: 'application/json', ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}), ...options.headers };
  let body: BodyInit | undefined;
  if (options.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(options.json); } else if (options.form) body = options.form;
  return app.request(url, { method: options.method ?? (body === undefined ? 'GET' : 'POST'), headers, body }, options.config ?? config());
}
export const json = async <T = Record<string, unknown>>(response: Response) => await response.clone().json() as T;

/** A staff member's workflow update with a fresh request id and the order's current version. */
export function workflow(c: Env, bearer: string, reference = 'NY-TEST-1') {
  const payload = async (data: Record<string, unknown>) => ({ request_id: crypto.randomUUID(), version: (await orderRow(reference))!.workflow_version, ...data });
  const send = async (data: Record<string, unknown>) => api(`/demo/staff/orders/${reference}/workflow`, { config: c, token: bearer, method: 'PATCH', json: await payload(data) });
  return {
    payload, send,
    advance: async (stage: string, data: Record<string, unknown> = {}) => send({ action: 'advance', stage, ...data }),
    ready: async () => { for (const item of await items((await orderRow(reference))!.id as number)) await send({ action: 'item_ready', item_id: item.id, ready: true }); },
  };
}

/** Runs queued jobs through the consumer, with Graph and the SMS gateway answered by `respond`. */
export async function drain(c: Env, jobs: NotifyMessage[], respond: (url: string, init?: RequestInit) => Response | Promise<Response> = () => new Response(null, { status: 202 }), queue = 'ny-notify-local') {
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/oauth2/')) return Response.json({ access_token: password(), expires_in: 3600 });
    return respond(url, init);
  });
  const messages = jobs.map(body => ({ id: crypto.randomUUID(), timestamp: new Date(), attempts: 1, body, ack: vi.fn(), retry: vi.fn() }));
  try {
    await consumeNotifications({ queue, messages, metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } }, ackAll: vi.fn(), retryAll: vi.fn() } as unknown as MessageBatch<NotifyMessage>, c);
    return { messages, calls: fetcher.mock.calls.filter(([input]) => !String(input instanceof Request ? input.url : input).includes('/oauth2/')) };
  } finally { fetcher.mockRestore(); }
}
/** The MIME message Graph received, decoded. */
export function graphBody(call: unknown[]): string {
  const mime = atob(String((call[1] as RequestInit).body));
  return mime.split('\r\n\r\n').slice(1).map(part => { try { return new TextDecoder().decode(Uint8Array.from(atob(part.split('\r\n--')[0].replace(/\r\n/g, '')), ch => ch.charCodeAt(0))); } catch { return part; } }).join('\n') + mime;
}
