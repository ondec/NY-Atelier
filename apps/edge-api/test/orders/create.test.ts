import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { api, config, consultation, customer, demoCustomer, drain, emailOn, events, fitting, graphBody, insert, json, now, orderRow, queued, staffToken } from './helpers';

const OFFICE = '/demo/staff/orders', STUDIO = '/demo/staff/studio/orders';
const alteration = (customerId: number, extra: Record<string, unknown> = {}) => ({ request_id: crypto.randomUUID(), category: 'Alterations', customer_id: customerId, items: [{ garment_name: 'Trouser hem adjustment' }], ...extra });
const custom = (customerId: number, extra: Record<string, unknown> = {}) => ({ request_id: crypto.randomUUID(), category: 'Custom', service_offering: 'bespoke', customer_id: customerId, items: [{ garment_name: 'Suit' }], ...extra });
const count = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
const reference = async (response: Response) => (await json<{ reference: string }>(response)).reference;

describe('DemoStaffOrderTest', () => {
  it('staff create one custom order from a confirmed consultation', async () => {
    const c = config(), { token } = await staffToken(c), client = await demoCustomer(), booked = await consultation();
    const payload: Record<string, unknown> = { ...custom(client, { consultation_id: booked }), items: [{ garment_name: 'Tailored suit' }, { garment_name: 'Dinner jacket' }] };
    const unheld = await api(OFFICE, { config: c, token, json: payload });
    expect(unheld.status).toBe(422);
    expect(Object.keys((await json<{ errors: object }>(unheld)).errors)).toEqual(['consultation_held']);
    payload.consultation_held = true;
    const created = await api(OFFICE, { config: c, token, json: payload });
    expect(created.status).toBe(201);
    const ref = await reference(created);
    const repeated = await api(OFFICE, { config: c, token, json: payload });
    expect(repeated.status).toBe(200);
    expect(await reference(repeated)).toBe(ref);
    const taken = await api(OFFICE, { config: c, token, json: { ...payload, request_id: crypto.randomUUID() } });
    expect(taken.status).toBe(409);
    expect(await json(taken)).toEqual({ message: 'This appointment is already linked to an order.' });
    const { orders } = await json<{ orders: Record<string, unknown>[] }>(await api('/demo/orders', { config: c }));
    const made = orders.find(o => o.reference === ref)!;
    expect(made).toMatchObject({ service_offering: 'Bespoke Tailor-Made Clothing', is_complete: false, consultation_id: booked });
    expect((made.items as { garment_name: string }[]).map(i => i.garment_name)).toEqual(['Tailored suit', 'Dinner jacket']);
    // The new-order form no longer offers the linked consultation.
    const options = await json<{ consultations: { id: string }[]; demo_customer_id: number; customer_count: number }>(await api(OFFICE + '/options', { config: c, token }));
    expect(options).toMatchObject({ demo_customer_id: client, customer_count: 1, consultations: [] });
  });

  it('creates alterations, refuses Ready-to-Wear, and repeats a request id as the same order', async () => {
    const c = config(), { token } = await staffToken(c), client = await demoCustomer(), payload = alteration(client);
    expect((await api(OFFICE, { config: c, token, json: { ...payload, category: 'Ready-to-Wear' } })).status).toBe(422);
    expect((await api(OFFICE, { config: c, token, json: payload })).status).toBe(201);
    expect((await api(OFFICE, { config: c, token, json: payload })).status).toBe(200);
    expect(await count('orders')).toBe(1);
  });

  it('only a confirmed consultation of the demo customer can be linked', async () => {
    const c = config(), { token } = await staffToken(c), client = await demoCustomer(), pending = await consultation('pending');
    const other = await api(OFFICE, { config: c, token, json: custom(await customer(), { consultation_id: pending, consultation_held: true }) });
    expect((await json<{ errors: object }>(other)).errors).toEqual({ consultation_id: ['Choose the consultation’s customer.'] });
    const unconfirmed = await api(OFFICE, { config: c, token, json: custom(client, { consultation_id: pending, consultation_held: 'yes' }) });
    expect((await json<{ errors: object }>(unconfirmed)).errors).toEqual({ consultation_id: ['Choose a confirmed consultation.'] });
    expect(await count('orders')).toBe(0);
  });

  it('a legacy long reference still finds the order made before short codes', async () => {
    const c = config(), { token } = await staffToken(c), client = await demoCustomer(), payload = alteration(client);
    const legacy = 'NY-ALT-' + payload.request_id.replace(/-/g, '').slice(0, 16).toUpperCase();
    await insert('orders', { customer_id: client, reference: legacy, category: 'Alterations', status: 'Order created', created_at: now(), updated_at: now() });
    const repeated = await api(OFFICE, { config: c, token, json: payload });
    expect(repeated.status).toBe(200);
    expect(await reference(repeated)).toBe(legacy);
  });
});

describe('OrderSourceTest', () => {
  it.each([[OFFICE, 'office'], [STUDIO, 'studio']])('%s saves source %s, which cannot be spoofed or changed on retry', async (url, source) => {
    const c = config(), { token } = await staffToken(c), client = await customer();
    const payload = { ...alteration(client), source: 'customer_app' };
    const created = await api(url, { config: c, token, json: payload });
    expect(created.status).toBe(201);
    const ref = await reference(created);
    expect(await orderRow(ref)).toMatchObject({ source });
    expect((await json<{ order: { source: string } }>(await api('/demo/staff/orders/' + ref, { config: c, token }))).order.source).toBe(source);
    const retry = await api(url, { config: c, token, json: { ...payload, source: 'studio' } });
    expect(retry.status).toBe(200);
    expect(await reference(retry)).toBe(ref);
    expect(await orderRow(ref)).toMatchObject({ source });
    expect(await count('orders')).toBe(1);
  });

  it('studio custom orders require order management', async () => {
    const c = config(), client = await customer();
    expect((await api(STUDIO, { config: c, json: {} })).status).toBe(401);
    const payload = { category: 'Custom', service_offering: 'bespoke', customer_id: client, items: [{ garment_name: 'Suit' }] };
    const reception = await staffToken(c, 'receptionist');
    const refused = await api(STUDIO, { config: c, token: reception.token, json: { request_id: crypto.randomUUID(), ...payload } });
    expect(refused.status).toBe(403);
    expect(await json(refused)).toEqual({ message: 'This action is unauthorized.' });
    expect(await count('orders')).toBe(0);

    const manager = await staffToken(c, 'manager'), requestId = crypto.randomUUID();
    const created = await api(STUDIO, { config: c, token: manager.token, json: { request_id: requestId, ...payload } });
    expect(created.status).toBe(201);
    const ref = await reference(created);
    // A short code (CUS + 4 characters without look-alikes), and a repeated tap returns the same order.
    expect(ref).toMatch(/^CUS-[2-9A-HJKMNP-Z]{4}$/);
    expect(await reference(await api(STUDIO, { config: c, token: manager.token, json: { request_id: requestId, ...payload } }))).toBe(ref);
    expect(await count('orders')).toBe(1);
    expect(await orderRow(ref)).toMatchObject({ category: 'Custom', source: 'studio', customer_id: client, store: 'atelier', created_by_id: manager.id });
  });

  it('the bespoke atelier reception may create custom orders for its own store', async () => {
    const c = config(), client = await customer();
    const atelier = await staffToken(c, 'receptionist', { staff_location: 'atelier' });
    const created = await api(STUDIO, { config: c, token: atelier.token, json: custom(client) });
    expect(created.status).toBe(201);
    expect(await orderRow(await reference(created))).toMatchObject({ store: 'atelier' });
    const rtw = await staffToken(c, 'receptionist', { staff_location: 'rtw_store' });
    expect((await api(STUDIO, { config: c, token: rtw.token, json: custom(client) })).status).toBe(403);
    const made = await api(STUDIO, { config: c, token: rtw.token, json: alteration(client) });
    expect(made.status).toBe(201);
    expect(await orderRow(await reference(made))).toMatchObject({ store: 'rtw_store' });
  });

  it('delivery details are saved with a delivery order', async () => {
    const c = config(), { token } = await staffToken(c, 'manager'), client = await customer();
    const delivery = { recipient_name: 'Ama Mensah', phone: '+233 24 000 0000', address: '12 Oxford Street', area: 'Osu, Accra', gps_code: 'ga1234567', directions: 'Blue gate opposite the pharmacy', latitude: 5.556, longitude: -0.1823 };
    const created = await api(STUDIO, { config: c, token, json: custom(client, { fulfilment_method: 'Delivery', delivery }) });
    expect(created.status).toBe(201);
    const shown = await json<{ order: { delivery: Record<string, unknown> } }>(await api('/demo/staff/orders/' + await reference(created), { config: c, token }));
    expect(shown.order.delivery).toMatchObject({ address: '12 Oxford Street', gps_code: 'GA-123-4567', latitude: 5.556, longitude: -0.1823 });
    const errors = async (extra: Record<string, unknown>) => Object.keys((await json<{ errors: object }>(await api(STUDIO, { config: c, token, json: custom(client, extra) }))).errors);
    expect(await errors({ fulfilment_method: 'Collection', delivery })).toEqual(['delivery']);
    expect(await errors({ fulfilment_method: 'Delivery', delivery: { ...delivery, address: '' } })).toEqual(['delivery.address']);
    expect(await errors({ fulfilment_method: 'Delivery', delivery: { ...delivery, longitude: null } })).toEqual(['delivery.longitude']);
    expect(await count('orders')).toBe(1);
  });

  it('the staff order list can be limited to one customer', async () => {
    const c = config(), { token } = await staffToken(c, 'receptionist'), first = await customer(), second = await customer();
    await insert('orders', { customer_id: first, reference: 'NY-CUS-FIRST', category: 'Custom', status: 'Order received' });
    await insert('orders', { customer_id: second, reference: 'NY-CUS-SECOND', category: 'Custom', status: 'Order received' });
    const one = await json<{ orders: { reference: string }[] }>(await api(OFFICE, { config: c, token, query: { customer: String(first) } }));
    expect(one.orders.map(o => o.reference)).toEqual(['NY-CUS-FIRST']);
    expect((await json<{ orders: unknown[] }>(await api(OFFICE, { config: c, token }))).orders).toHaveLength(2);
    expect((await json<{ orders: unknown[] }>(await api(OFFICE, { config: c, token, query: { customer: '' } }))).orders).toHaveLength(2);
  });

  it('read-only staff see each saved source in the shared list and details', async () => {
    const c = config(), { token } = await staffToken(c, 'receptionist'), client = await customer();
    const sources = ['customer_app', 'studio', 'office', null];
    for (const [index, source] of sources.entries()) await insert('orders', { customer_id: client, reference: 'SOURCE-' + index, category: 'Ready-to-Wear', status: 'Order received', source });
    const { orders } = await json<{ orders: Record<string, unknown>[] }>(await api(OFFICE, { config: c, token }));
    expect(orders.map(o => o.source)).toEqual(sources);
    // A receptionist without order management sees the customer view of each order.
    expect(orders[0]).not.toHaveProperty('delivery');
    expect((await json<{ order: { source: string } }>(await api(OFFICE + '/SOURCE-0', { config: c, token }))).order.source).toBe('customer_app');
  });
});

describe('Creating from a fitting and telling the customer (ProductionTest, OrderFlowNotificationsTest)', () => {
  it('moves the fitting’s inspiration to the order and confirms the measurements', async () => {
    const c = config(), { token } = await staffToken(c, 'manager'), client = await customer(), fit = await fitting(client), photo = crypto.randomUUID();
    await insert('fitting_attachments', { id: photo, measurement_id: fit, path: `${client}/${fit}/${photo}.jpg`, name: 'old-look.jpg', mime_type: 'image/jpeg', size: 10, created_at: now(), updated_at: now() });
    const created = await api(STUDIO, { config: c, token, json: custom(client, { measurement_id: fit, specifications: ' Single-breasted, two buttons ' }) });
    expect(created.status).toBe(201);
    const ref = await reference(created);
    expect(await count('fitting_attachments')).toBe(0);
    const { order } = await json<{ order: Record<string, unknown> & { workflow: { current: string; version: number }; attachments: { id: string }[]; items: { status: string }[] } }>(await api(OFFICE + '/' + ref, { config: c, token }));
    expect(order.workflow).toMatchObject({ current: 'measurements', version: 2 });
    expect(order.specifications).toBe('Single-breasted, two buttons');
    expect(order.attachments.map(a => a.id)).toEqual([photo]);
    expect(order.items[0].status).toBe('Measurements confirmed');
    const history = await events();
    expect(history.map(e => [e.title, e.action_type, e.notified_at !== null])).toEqual([['Order created', 'created', true], ['Measurements confirmed', 'advance', false]]);
  });

  it('a measurement from another customer is refused', async () => {
    const c = config(), { token } = await staffToken(c), client = await customer(), fit = await fitting(await customer());
    const refused = await api(OFFICE, { config: c, token, json: alteration(client, { measurement_id: fit }) });
    expect((await json<{ errors: object }>(refused)).errors).toEqual({ measurement_id: ['The selected measurement id is invalid.'] });
  });

  it('a new order emails the customer once the queue sends it', async () => {
    const c = emailOn(), { token } = await staffToken(c, 'manager'), client = await customer({ email: 'customer@example.test' });
    const created = await api(STUDIO, { config: c, token, json: custom(client, { specifications: 'Navy suit' }) });
    expect(created.status).toBe(201);
    const jobs = queued(c);
    expect(jobs).toEqual([expect.objectContaining({ type: 'order.update', id: expect.stringMatching(/^order-event-\d+$/) })]);
    expect((await events())[0]).toMatchObject({ external_channel: 'email', external_status: 'submitted' });
    const { calls } = await drain(c, jobs);
    const mail = graphBody(calls[0]);
    expect(mail).toContain('To: customer@example.test');
    expect(mail).toContain('Order created');
    expect(mail).toContain(`NY Atelier · Order ${await reference(created)} update`.slice(0, 10));
    expect((await events())[0]).toMatchObject({ external_status: 'submitted', external_delivered_at: expect.any(String) });
  });
});
