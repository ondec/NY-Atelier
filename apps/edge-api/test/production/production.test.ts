import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../../src/env';
import { api, batched, config, customer, drain, emailOn, events, fitting, graphBody, insert, items, json, now, orderRow, queued, staffToken } from '../orders/helpers';

// ProductionTest, OrderFlowNotificationsTest and ReceptionPackagingTest (the production hand-offs).
let client: number;
beforeEach(async () => { client = await customer({ name: 'Production customer', phone: '+233 24 000 0001', email: 'customer@example.test' }); });

async function make(reference: string, category = 'Custom', extra: Record<string, unknown> = {}) {
  const id = await insert('orders', { customer_id: client, reference, category, status: 'Order received', workflow_stage: 'received', payment_status: 'Deposit paid',
    sent_to_production_at: now(), created_at: now(), updated_at: now(), ...extra });
  return id;
}
const tailor = (c: Env, name = 'Kwame Tailor') => staffToken(c, 'tailor', { name });
const advance = async (c: Env, token: string, reference: string, stage: string, base = 'production', extra: Record<string, unknown> = {}) =>
  api(`/demo/staff/${base === 'production' ? 'production' : 'orders'}/${reference}/workflow`, { config: c, token, method: 'PATCH',
    json: { request_id: crypto.randomUUID(), version: (await orderRow(reference))!.workflow_version, action: 'advance', stage, ...extra } });
type Detail = { order: Record<string, unknown> & { workflow: Record<string, unknown>; production: Record<string, unknown>; attachments: { id: string }[] }; customer: Record<string, unknown>; fitting: { values: Record<string, unknown> } | null; tailors: unknown[]; can_manage: boolean };
type List = { orders: Record<string, unknown>[]; tailors: unknown[]; can_manage: boolean; seen_at: string | null };

describe('NY Production', () => {
  it('shows production managers custom and alteration orders without payments', async () => {
    const c = config();
    await make('NY-CUS-ONE', 'Custom', { specifications: 'Navy wool, peak lapel' });
    await make('NY-ALT-ONE', 'Alterations');
    await make('NY-RTW-ONE', 'Ready-to-Wear');
    const { token } = await staffToken(c, 'production');
    const list = await json<List>(await api('/demo/staff/production', { config: c, token }));
    expect(list.orders).toHaveLength(2);
    expect(list.can_manage).toBe(true);
    expect(list.orders[0]).not.toHaveProperty('payment_status');
    const detail = await json<Detail>(await api('/demo/staff/production/NY-CUS-ONE', { config: c, token }));
    expect(detail.order.specifications).toBe('Navy wool, peak lapel');
    expect(detail.customer.phone).toBe('+233 24 000 0001');
    expect(detail.order.workflow.can_manage).toBe(true);
    expect(detail.order).not.toHaveProperty('payment_status');
    expect((await api('/demo/staff/production/NY-RTW-ONE', { config: c, token })).status).toBe(404);
    // Production managers don't reach the general order desk, sales or customer records.
    // The consultations desk arrives in M9.
    for (const path of ['/demo/staff/orders', '/demo/staff/customers']) expect((await api(path, { config: c, token })).status).toBe(403);
  });

  it('records assigning and reassigning a tailor and limits what tailors see', async () => {
    const c = config(), first = await tailor(c, 'Kwame Tailor'), second = await tailor(c, 'Efua Tailor');
    const id = await make('NY-CUS-ASSIGN');
    await make('NY-CUS-OTHER');
    const { token } = await staffToken(c, 'production');
    const assign = (bearer: string, tailorId: unknown) => api('/demo/staff/production/NY-CUS-ASSIGN/tailor', { config: c, token: bearer, method: 'PATCH', json: { tailor_id: tailorId } });
    expect((await json<Detail>(await assign(token, first.id))).order.assigned_tailor).toEqual({ id: first.id, name: 'Kwame Tailor' });
    expect((await json<Detail>(await assign(token, second.id))).order.assigned_tailor).toEqual({ id: second.id, name: 'Efua Tailor' });
    const reception = await staffToken(c, 'receptionist');
    expect(await json(await assign(token, reception.id))).toEqual({ message: 'The selected tailor id is invalid.', errors: { tailor_id: ['The selected tailor id is invalid.'] } });
    expect((await assign(token, second.id)).status).toBe(200);
    const assignments = (await events(id)).filter(e => e.action_type === 'assignment');
    expect(assignments.map(e => [e.title, e.explanation, e.client_visible])).toEqual([['Assigned to Kwame Tailor', null, 0], ['Reassigned to Efua Tailor', 'Previously with Kwame Tailor.', 0]]);

    const mine = await json<List>(await api('/demo/staff/production', { config: c, token: second.token }));
    expect([mine.orders.map(o => o.reference), mine.can_manage, mine.tailors]).toEqual([['NY-CUS-ASSIGN'], false, []]);
    expect((await json<Detail>(await api('/demo/staff/production/NY-CUS-ASSIGN', { config: c, token: second.token }))).order.workflow.can_manage).toBe(false);
    expect((await api('/demo/staff/production/NY-CUS-OTHER', { config: c, token: second.token })).status).toBe(404);
    expect((await assign(second.token, null)).status).toBe(403);
    expect((await json<List>(await api('/demo/staff/production', { config: c, token: first.token }))).orders).toHaveLength(0);
    expect((await assign(token, undefined)).status).toBe(422);
  });

  it('lets the production manager move an order to the next workroom stage only', async () => {
    const c = config();
    await make('NY-CUS-STAGE');
    const { token } = await staffToken(c, 'production');
    expect((await advance(c, token, 'NY-CUS-STAGE', 'measurements')).status).toBe(403);
    await env.DB.prepare("UPDATE orders SET workflow_stage='in_production' WHERE reference='NY-CUS-STAGE'").run();
    expect((await json<Detail>(await api('/demo/staff/production/NY-CUS-STAGE', { config: c, token }))).order.workflow.can_advance).toBe(true);
    const done = await advance(c, token, 'NY-CUS-STAGE', 'production_done', 'production', { note: 'Inspected' });
    expect(done.status).toBe(200);
    const body = await json<Detail & { notification: unknown }>(done);
    expect([body.order.workflow.current, body.notification]).toEqual(['production_done', null]);
    const cancel = await api('/demo/staff/production/NY-CUS-STAGE/workflow', { config: c, token, method: 'PATCH', json: { request_id: crypto.randomUUID(), version: 2, action: 'cancel', note: 'x' } });
    expect(await json(cancel)).toEqual({ message: 'The front desk handles this from NY Office or NY Studio.' });
    const someone = await tailor(c);
    expect((await api('/demo/staff/production/NY-CUS-STAGE/workflow', { config: c, token: someone.token, method: 'PATCH', json: { request_id: crypto.randomUUID(), version: 2, action: 'note', note: 'x' } })).status).toBe(403);
  });

  it('moves a fitting’s inspiration to the new order and starts production when sent', async () => {
    const c = config(), fit = await fitting(client), photo = crypto.randomUUID();
    await insert('fitting_attachments', { id: photo, measurement_id: fit, path: `${client}/${fit}/${photo}.jpg`, name: 'old-look.jpg', mime_type: 'image/jpeg', size: 10, created_at: now(), updated_at: now() });
    const { token } = await staffToken(c, 'manager');
    const created = await api('/demo/staff/studio/orders', { config: c, token, json: { request_id: crypto.randomUUID(), category: 'Custom', service_offering: 'bespoke',
      customer_id: client, measurement_id: fit, specifications: 'Single-breasted, two buttons', items: [{ garment_name: 'Suit' }] } });
    expect(created.status).toBe(201);
    const { reference } = await json<{ reference: string }>(created);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM fitting_attachments').first<{ n: number }>())!.n).toBe(0);
    expect((await json<Detail>(await api('/demo/staff/orders/' + reference, { config: c, token }))).order.workflow.current).toBe('measurements');
    const sent = await api(`/demo/staff/orders/${reference}/send-to-production`, { config: c, token, method: 'POST' });
    expect((await json<Detail>(sent)).order.workflow.current).toBe('in_production');
    const row = await orderRow(reference);
    expect((await events(row!.id as number)).filter(e => e.stage_key !== null).map(e => e.title)).toEqual(['Order created', 'Measurements confirmed', 'Design & quotation approved', 'In production']);
    expect((await items(row!.id as number))[0].status).toBe('In production');
    const production = await staffToken(c, 'production');
    const detail = await json<Detail>(await api('/demo/staff/production/' + reference, { config: c, token: production.token }));
    expect([detail.order.specifications, detail.order.attachments[0].id, detail.fitting!.values.chest]).toEqual(['Single-breasted, two buttons', photo, 100]);
  });

  it('reaches production only once the brief is complete and the order is sent', async () => {
    const c = config(), fit = await fitting(client), manager = await staffToken(c, 'manager');
    const created = await api('/demo/staff/orders', { config: c, token: manager.token, json: { request_id: crypto.randomUUID(), category: 'Custom', service_offering: 'bespoke', customer_id: client, items: [{ garment_name: 'Kaftan' }] } });
    const { reference } = await json<{ reference: string }>(created);
    expect((await orderRow(reference))!.created_by_id).toBe(manager.id);
    const before = await json<Detail>(await api('/demo/staff/orders/' + reference, { config: c, token: manager.token }));
    expect([before.order.production.sent_at, before.order.production.can_send, (before.order.production.missing as unknown[]).length]).toEqual([null, false, 2]);
    const refused = await api(`/demo/staff/orders/${reference}/send-to-production`, { config: c, token: manager.token, method: 'POST' });
    expect(await json(refused)).toEqual({ message: 'Link the customer’s fitting. (and 1 more error)', errors: { production: ['Link the customer’s fitting.', 'Write the specifications for production.'] } });

    const production = await staffToken(c, 'production');
    expect((await json<List>(await api('/demo/staff/production', { config: c, token: production.token }))).orders).toHaveLength(0);
    expect((await api('/demo/staff/production/' + reference, { config: c, token: production.token })).status).toBe(404);
    expect((await api(`/demo/staff/orders/${reference}/send-to-production`, { config: c, token: production.token, method: 'POST' })).status).toBe(403);

    // Reception fills in the brief (linking the fitting confirms the measurements) and sends it.
    const reception = await staffToken(c, 'receptionist', { name: 'Abena Reception' });
    const briefed = await json<Detail>(await api(`/demo/staff/orders/${reference}/brief`, { config: c, token: reception.token, method: 'PATCH', json: { specifications: '  Ivory linen, embroidered placket ', measurement_id: fit } }));
    expect([briefed.order.specifications, briefed.order.measurement_id, briefed.order.production.missing, briefed.order.workflow.current]).toEqual(['Ivory linen, embroidered placket', fit, [], 'measurements']);
    const sent = await json<Detail>(await api(`/demo/staff/orders/${reference}/send-to-production`, { config: c, token: reception.token, method: 'POST' }));
    expect([sent.order.production.sent_by, sent.order.production.can_send]).toEqual(['Abena Reception', false]);
    expect((await api(`/demo/staff/orders/${reference}/brief`, { config: c, token: reception.token, method: 'PATCH', json: { specifications: 'Changed' } })).status).toBe(403);

    expect((await json<List>(await api('/demo/staff/production', { config: c, token: production.token }))).orders).toHaveLength(1);
    const back = (reason: string) => api(`/demo/staff/production/${reference}/return`, { config: c, token: production.token, json: { reason } });
    expect((await back('')).status).toBe(422);
    expect(await json(await back('Sleeve length missing from the fitting'))).toEqual({ returned: true });
    expect((await json<List>(await api('/demo/staff/production', { config: c, token: production.token }))).orders).toHaveLength(0);

    const returned = await json<Detail>(await api('/demo/staff/orders/' + reference, { config: c, token: reception.token }));
    expect([returned.order.production.sent_at, returned.order.workflow.current, returned.order.production.return_reason, returned.order.production.can_send])
      .toEqual([null, 'measurements', 'Sleeve length missing from the fitting', true]);
    const again = await json<Detail>(await api(`/demo/staff/orders/${reference}/send-to-production`, { config: c, token: reception.token, method: 'POST' }));
    expect(again.order.production.return_reason).toBeNull();
    const id = (await orderRow(reference))!.id as number;
    expect((await events(id)).filter(e => e.action_type === 'production').map(e => e.title)).toEqual(['Sent to production', 'Returned from production', 'Sent back to production']);
  });

  it('lets only the sales desk or the creator send, and alterations need a description', async () => {
    const c = config();
    await make('NY-ALT-SEND', 'Alterations', { sent_to_production_at: null, specifications: 'Take in waist 2cm' });
    const records = await staffToken(c, 'records');
    expect((await api('/demo/staff/orders/NY-ALT-SEND/send-to-production', { config: c, token: records.token, method: 'POST' })).status).toBe(403);
    const reception = await staffToken(c, 'receptionist', { name: 'Kofi Reception' });
    await env.DB.prepare("UPDATE orders SET specifications=NULL WHERE reference='NY-ALT-SEND'").run();
    expect((await json<Detail>(await api('/demo/staff/orders/NY-ALT-SEND', { config: c, token: reception.token }))).order.production.missing).toEqual(['Describe the alterations for production.']);
    await env.DB.prepare("UPDATE orders SET specifications='Take in waist 2cm' WHERE reference='NY-ALT-SEND'").run();
    const sent = await json<Detail>(await api('/demo/staff/orders/NY-ALT-SEND/send-to-production', { config: c, token: reception.token, method: 'POST' }));
    expect([sent.order.production.sent_by, sent.order.workflow.current]).toEqual(['Kofi Reception', 'in_production']);
    expect((await api('/demo/staff/orders/NY-ALT-SEND/send-to-production', { config: c, token: reception.token, method: 'POST' })).status).toBe(403);
  });

  it('treats packed and handed-over orders as finished in production', async () => {
    const c = config();
    for (const [reference, stage] of [['NY-CUS-SEWING', 'in_production'], ['NY-CUS-PACKED', 'packaged'], ['NY-CUS-DONE', 'production_done'], ['NY-CUS-READY', 'ready_collection']]) await make(reference, 'Custom', { workflow_stage: stage });
    const { token } = await staffToken(c, 'production');
    const list = await json<List>(await api('/demo/staff/production', { config: c, token }));
    expect(Object.fromEntries(list.orders.map(o => [o.reference, o.is_complete]))).toEqual({ 'NY-CUS-DONE': false, 'NY-CUS-PACKED': true, 'NY-CUS-READY': true, 'NY-CUS-SEWING': false });
    // In progress first, then by expected date and newest.
    expect(list.orders.map(o => o.reference)).toEqual(['NY-CUS-DONE', 'NY-CUS-SEWING', 'NY-CUS-READY', 'NY-CUS-PACKED']);
    expect(await json(await api('/demo/staff/production/NY-CUS-PACKED/return', { config: c, token, json: { reason: 'Wrong colour' } }))).toEqual({ message: 'Production is already finished for this order.' });
    const owner = await staffToken(c, 'owner');
    expect((await json<Detail>(await api('/demo/staff/orders/NY-CUS-DONE', { config: c, token: owner.token }))).order.production.finished).toBe(true);
    expect((await json<Detail>(await api('/demo/staff/orders/NY-CUS-SEWING', { config: c, token: owner.token }))).order.production.finished).toBe(false);
  });

  it('counts orders that arrived since the bell was last seen', async () => {
    const c = config(), someone = await tailor(c), yesterday = new Date(Date.now() - 86_400_000).toISOString().replace(/\.\d+Z$/, '.000000Z');
    await make('NY-CUS-OLD', 'Custom', { sent_to_production_at: yesterday, assigned_tailor_id: someone.id, assigned_at: yesterday });
    const manager = await staffToken(c, 'production');
    const expected = yesterday.replace('.000000Z', '+00:00');
    const first = await json<List>(await api('/demo/staff/production', { config: c, token: manager.token }));
    expect([first.seen_at, first.orders[0].arrived_at]).toEqual([null, expected]);
    const seen = await json<{ seen_at: string }>(await api('/demo/staff/production/seen', { config: c, token: manager.token, method: 'POST' }));
    expect(seen.seen_at).toMatch(/\+00:00$/);
    expect((await json<List>(await api('/demo/staff/production', { config: c, token: manager.token }))).seen_at).toBe(seen.seen_at);
    const mine = await json<List>(await api('/demo/staff/production', { config: c, token: someone.token }));
    expect([mine.seen_at, mine.orders[0].arrived_at]).toEqual([null, expected]);
  });

  it('hands a finished order to reception to package, once', async () => {
    const c = config(), { token } = await staffToken(c);
    const id = await make('NY-CUS-TEST01', 'Custom', { status: 'Production done', workflow_stage: 'production_done', fulfilment_method: 'Delivery' });
    await insert('order_items', { order_id: id, garment_name: 'Kaftan', status: 'Final checks complete', completed_at: now(), created_at: now(), updated_at: now() });
    expect(await json(await api('/demo/staff/production/NY-CUS-TEST01/to-reception', { config: c, token, method: 'POST' }))).toEqual({ handed: true });
    expect((await orderRow('NY-CUS-TEST01'))!.handed_to_front_desk_at).not.toBeNull();
    const twice = await api('/demo/staff/production/NY-CUS-TEST01/to-reception', { config: c, token, method: 'POST' });
    expect([twice.status, await json(twice)]).toEqual([409, { message: 'This order is already with reception.' }]);
    const alerts = await json<{ alerts: { kind: string }[] }>(await api('/demo/staff/front-desk/alerts', { config: c, token }));
    expect(alerts.alerts[0].kind).toBe('to_package');
    // Production no longer packs it.
    const pack = await advance(c, token, 'NY-CUS-TEST01', 'packaged');
    expect(await json(pack)).toEqual({ message: 'Reception packs this order now.' });
  });

  it('needs a production sign-in', async () => {
    const c = config();
    await make('NY-CUS-ONE');
    expect((await api('/demo/staff/production', { config: c })).status).toBe(401);
    const records = await staffToken(c, 'records');
    expect(await json(await api('/demo/staff/production', { config: c, token: records.token }))).toEqual({ message: 'This action is unauthorized.' });
    const someone = await tailor(c);
    expect((await api('/demo/staff/production/NY-CUS-ONE/return', { config: c, token: someone.token, json: { reason: 'Because' } })).status).toBe(403);
    const wrong = await api('/demo/staff/production/NY-CUS-ONE', { config: c, token: someone.token, method: 'DELETE' });
    expect([wrong.status, wrong.headers.get('Allow')]).toEqual([405, 'GET, HEAD']);
  });
});

describe('Order hand-off emails (OrderFlowNotificationsTest)', () => {
  const mailing = () => emailOn({ NY_FRONT_DESK_EMAIL: 'orders@example.test' });
  const alerts = (c: Env) => batched(c).filter(job => job.type === 'order.staff-alert');

  it('emails the customer and the production manager, then tells the front desk when it is packed', async () => {
    const c = mailing();
    const manager = await staffToken(c, 'production', { email: 'production@example.test' });
    await staffToken(c, 'production', { email: 'inactive@example.test', staff_active: 0 });
    const fit = await fitting(client);
    const reception = await staffToken(c, 'receptionist');
    const owner = await staffToken(c, 'manager');
    const created = await api('/demo/staff/studio/orders', { config: c, token: owner.token, json: { request_id: crypto.randomUUID(), category: 'Custom', service_offering: 'bespoke',
      customer_id: client, measurement_id: fit, specifications: 'Navy suit', items: [{ garment_name: 'Suit' }] } });
    const { reference } = await json<{ reference: string }>(created);
    expect(queued(c).map(job => job.type)).toEqual(['order.update']);

    expect((await api(`/demo/staff/orders/${reference}/send-to-production`, { config: c, token: reception.token, method: 'POST' })).status).toBe(200);
    const sent = alerts(c);
    expect(sent).toEqual([expect.objectContaining({ kind: 'sent_to_production', userId: manager.id })]);
    // Customer notices: Order created, then In production (Design is not a customer stage).
    const notices = queued(c).filter(job => job.type === 'order.update');
    const titles = await Promise.all(notices.map(job => env.DB.prepare('SELECT title FROM order_events WHERE id=?').bind(job.eventId).first<{ title: string }>()));
    expect(titles.map(row => row!.title)).toEqual(['Order created', 'In production']);
    const { calls } = await drain(c, sent);
    const mail = graphBody(calls[0]);
    for (const text of ['To: production@example.test', `/production?order=${reference}`, 'Email: customer@example.test', '1.: Suit', 'Navy suit', 'Chest / bust: 100 cm']) expect(mail).toContain(text);
    expect(mail).not.toContain('GHS');

    // Production finishes, packs it and hands it back; the front-desk mailbox is told.
    await advance(c, manager.token, reference, 'production_done');
    const item = (await items((await orderRow(reference))!.id as number))[0];
    await api(`/demo/staff/production/${reference}/workflow`, { config: c, token: manager.token, method: 'PATCH', json: { request_id: crypto.randomUUID(), version: (await orderRow(reference))!.workflow_version, action: 'item_ready', item_id: item.id, ready: true } });
    expect(alerts(c)).toHaveLength(1);
    expect((await advance(c, manager.token, reference, 'packaged')).status).toBe(200);
    const back = alerts(c).slice(1);
    expect(back).toEqual([expect.objectContaining({ kind: 'back_to_front_desk', userId: null })]);
    const desk = graphBody((await drain(c, back)).calls[0]);
    expect(desk).toContain('To: orders@example.test');
    expect(desk).toContain('Back from production');
    expect((await json<List>(await api('/demo/staff/production', { config: c, token: manager.token }))).orders[0].is_complete).toBe(true);

    const bell = await json<{ alerts: { reference: string; kind: string }[]; seen_at: string | null }>(await api('/demo/staff/front-desk/alerts', { config: c, token: reception.token }));
    expect([bell.alerts[0].reference, bell.alerts[0].kind, bell.seen_at]).toEqual([reference, 'packed', null]);
    await api('/demo/staff/front-desk/seen', { config: c, token: reception.token, method: 'POST' });
    expect((await json<{ seen_at: string | null }>(await api('/demo/staff/front-desk/alerts', { config: c, token: reception.token }))).seen_at).not.toBeNull();
    expect((await json<Detail>(await api('/demo/staff/orders/' + reference, { config: c, token: reception.token }))).order.workflow.current).toBe('packaged');
  });

  it('tells the front desk when production sends an order back', async () => {
    const c = mailing();
    await make('NY-ALT-BACK', 'Alterations', { status: 'In production', workflow_stage: 'in_production', specifications: 'Shorten' });
    const { token } = await staffToken(c, 'production');
    expect((await api('/demo/staff/production/NY-ALT-BACK/return', { config: c, token, json: { reason: 'Which sleeve?' } })).status).toBe(200);
    expect(await orderRow('NY-ALT-BACK')).toMatchObject({ workflow_stage: 'received', status: 'Order created' });
    const mail = graphBody((await drain(c, alerts(c))).calls[0]);
    expect(mail).toContain('To: orders@example.test');
    expect(mail).toContain('Production sent this order back: Which sleeve?');
    const reception = await staffToken(c, 'receptionist');
    const bell = await json<{ alerts: { kind: string; reason: string }[] }>(await api('/demo/staff/front-desk/alerts', { config: c, token: reception.token }));
    expect([bell.alerts[0].kind, bell.alerts[0].reason]).toEqual(['returned', 'Which sleeve?']);
  });

  it('sends staff emails only with a delivering mailer', async () => {
    const c = config({ MAIL_MAILER: 'log' });
    await staffToken(c, 'production', { email: 'production@example.test' });
    await make('NY-ALT-LOG', 'Alterations', { status: 'Order created', sent_to_production_at: null, specifications: 'Shorten' });
    const reception = await staffToken(c, 'receptionist');
    expect((await api('/demo/staff/orders/NY-ALT-LOG/send-to-production', { config: c, token: reception.token, method: 'POST' })).status).toBe(200);
    expect(alerts(c)).toHaveLength(0);
  });

  it('turns a Ready-to-Wear purchase into an alteration but keeps its sale', async () => {
    const c = config();
    const id = await make('NY-RTW-ALTER', 'Ready-to-Wear', { status: 'Order created', payment_status: 'Paid', fulfilment_method: 'Collection', sent_to_production_at: null });
    await insert('order_items', { order_id: id, garment_name: 'Linen shirt · Size M', status: 'Order created', created_at: now(), updated_at: now() });
    const alter = (token: string, specifications: string, reference = 'NY-RTW-ALTER') => api(`/demo/staff/orders/${reference}/needs-alteration`, { config: c, token, json: { specifications } });
    const records = await staffToken(c, 'records');
    expect((await alter(records.token, 'Shorten sleeves')).status).toBe(403);
    const reception = await staffToken(c, 'receptionist');
    expect((await alter(reception.token, '')).status).toBe(422);
    const changed = await json<Detail>(await alter(reception.token, 'Shorten sleeves 2cm'));
    expect([changed.order.category, changed.order.original_category, changed.order.payment_status, changed.order.production.can_send]).toEqual(['Alterations', 'Ready-to-Wear', 'Paid', true]);
    expect((await json<Detail>(await api('/demo/staff/orders/NY-RTW-ALTER/send-to-production', { config: c, token: reception.token, method: 'POST' }))).order.workflow.current).toBe('in_production');
    expect((await alter(reception.token, 'Again')).status).toBe(422);
    await make('NY-RTW-DONE', 'Ready-to-Wear', { status: 'Collected', workflow_stage: 'collected', completed_at: now(), sent_to_production_at: null });
    expect(await json(await alter(reception.token, 'Shorten', 'NY-RTW-DONE'))).toEqual({ message: 'Only a Ready-to-Wear order that hasn’t been handed over can become an alteration.' });
  });
});
