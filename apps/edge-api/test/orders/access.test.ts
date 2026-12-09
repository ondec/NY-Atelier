import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { JPEG, PNG, file, mp4 } from '../records/helpers';
import { token as customerToken } from '../customers/helpers';
import { api, batched, config, customer, drain, events, graphBody, insert, items, json, now, order, orderRow, staffToken, workflow } from './helpers';

const upload = (...files: File[]) => { const form = new FormData(); for (const f of files) form.append('attachments[]', f); return form; };
const ATTACH = '/demo/staff/orders/NY-TEST-1/attachments';

describe('Order inspiration (ProductionTest)', () => {
  it('is uploaded to orders and only visible to people working on them', async () => {
    const c = config(), { id } = await order({ category: 'Custom' }), manager = await staffToken(c, 'manager');
    const added = await api(ATTACH, { config: c, token: manager.token, form: upload(file(JPEG, 'look.jpg', 'image/png')) });
    expect(added.status).toBe(201);
    const list = (await json<{ attachments: { id: string; name: string; mime_type: string; size: number }[] }>(added)).attachments;
    expect(list).toEqual([{ id: expect.any(String), name: 'look.jpg', mime_type: 'image/jpeg', size: JPEG.length }]);
    const photo = list[0].id;
    const stored = await env.DB.prepare('SELECT path FROM order_attachments WHERE id=?').bind(photo).first<{ path: string }>();
    expect(stored!.path).toBe(`orders/${id}/${photo}.jpg`);
    const served = await api(`${ATTACH}/${photo}`, { config: c, token: manager.token });
    expect(served.status).toBe(200);
    expect(served.headers.get('Content-Type')).toBe('image/jpeg');
    expect(served.headers.get('Content-Security-Policy')).toMatch(/default-src 'none'.*sandbox/);
    expect((await json<{ order: { attachments: { name: string }[] } }>(await api('/demo/staff/orders/NY-TEST-1', { config: c, token: manager.token }))).order.attachments[0].name).toBe('look.jpg');

    const tailor = await staffToken(c, 'tailor');
    expect((await api(`${ATTACH}/${photo}`, { config: c, token: tailor.token })).status).toBe(404);
    await env.DB.prepare('UPDATE orders SET assigned_tailor_id=? WHERE id=?').bind(tailor.id, id).run();
    expect((await api(`${ATTACH}/${photo}`, { config: c, token: tailor.token })).status).toBe(200);
    const refused = await api(ATTACH, { config: c, token: tailor.token, form: upload(file(PNG, 'more.png')) });
    expect(refused.status).toBe(403);
    expect(await json(refused)).toEqual({ message: 'You can’t add inspiration to this order.' });
    expect((await api(`${ATTACH}/${photo}`, { config: c, token: tailor.token, method: 'DELETE' })).status).toBe(403);

    const production = await staffToken(c, 'production');
    const removed = await api(`${ATTACH}/${photo}`, { config: c, token: production.token, method: 'DELETE' });
    expect(await json(removed)).toEqual({ deleted: true });
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM order_attachments').first<{ n: number }>())!.n).toBe(0);
    expect(await env.MEDIA.head('fittings/' + stored!.path)).toBeNull();
    expect((await api(`${ATTACH}/${photo}`, { config: c, token: production.token, method: 'DELETE' })).status).toBe(404);
  });

  it('keeps a file another order or fitting still uses', async () => {
    const c = config(), { id } = await order({ category: 'Custom' }), manager = await staffToken(c, 'manager'), shared = crypto.randomUUID();
    const path = `1/1/${shared}.jpg`;
    await env.MEDIA.put('fittings/' + path, JPEG);
    const other = await order({ reference: 'NY-OTHER', category: 'Custom' }, await customer());
    await insert('order_attachments', { id: shared, order_id: id, path, name: 'a.jpg', mime_type: 'image/jpeg', size: 1, created_at: now(), updated_at: now() });
    await insert('order_attachments', { id: crypto.randomUUID(), order_id: other.id, path, name: 'a.jpg', mime_type: 'image/jpeg', size: 1, created_at: now(), updated_at: now() });
    expect((await api(`${ATTACH}/${shared}`, { config: c, token: manager.token, method: 'DELETE' })).status).toBe(200);
    expect(await env.MEDIA.head('fittings/' + path)).not.toBeNull();
  });

  it('limits an order to 12 files and checks every file’s bytes', async () => {
    const c = config(), { id } = await order({ category: 'Alterations' }), reception = await staffToken(c, 'receptionist');
    for (let i = 0; i < 10; i++) await insert('order_attachments', { id: crypto.randomUUID(), order_id: id, path: `orders/${id}/x${i}.jpg`, name: `x${i}.jpg`, mime_type: 'image/jpeg', size: 1, created_at: now(), updated_at: now() });
    const many = await api(ATTACH, { config: c, token: reception.token, form: upload(file(JPEG, 'a.jpg'), file(JPEG, 'b.jpg'), file(JPEG, 'c.jpg')) });
    expect(many.status).toBe(422);
    expect((await json<{ errors: object }>(many)).errors).toEqual({ attachments: ['An order can have up to 12 photos and videos.'] });
    const fake = await api(ATTACH, { config: c, token: reception.token, form: upload(file(new TextEncoder().encode('<svg/>'), 'look.jpg', 'image/jpeg')) });
    expect(fake.status).toBe(422);
    expect(Object.keys((await json<{ errors: object }>(fake)).errors)).toEqual(['attachments.0']);
    expect((await api(ATTACH, { config: c, token: reception.token, form: new FormData() })).status).toBe(422);
    // A real photo with a page hidden after it is refused, and nothing is stored, even alongside a good photo.
    const before = (await env.MEDIA.list({ prefix: `fittings/orders/${id}/` })).objects.length;
    const disguised = await api(ATTACH, { config: c, token: reception.token, form: upload(file(PNG, 'good.png'), file(Uint8Array.from([...JPEG, ...new TextEncoder().encode('<script>alert(1)</script>')]), 'look.jpg', 'image/jpeg')) });
    expect(disguised.status).toBe(422);
    expect((await json<{ errors: object }>(disguised)).errors).toEqual({ attachments: ['This photo looks damaged or has extra data attached. Save it again as a JPG and try again.'] });
    expect((await env.MEDIA.list({ prefix: `fittings/orders/${id}/` })).objects.length).toBe(before);
    const two = await api(ATTACH, { config: c, token: reception.token, form: upload(file(mp4(), 'clip.mp4'), file(PNG, 'b.png')) });
    expect(two.status).toBe(201);
    expect((await json<{ attachments: unknown[] }>(two)).attachments).toHaveLength(12);
  });

  it('needs a staff sign-in and a known order', async () => {
    const c = config(), owner = await staffToken(c), client = await customer();
    await order();
    expect((await api(ATTACH, { config: c, form: upload(file(JPEG, 'a.jpg')) })).status).toBe(401);
    const shopper = await customerToken(client);
    expect(await json(await api(ATTACH, { config: c, token: shopper, form: upload(file(JPEG, 'a.jpg')) }))).toEqual({ message: 'Sign in with your staff account.' });
    const unknown = await api('/demo/staff/orders/UNKNOWN/attachments', { config: c, token: owner.token, form: upload(file(JPEG, 'a.jpg')) });
    expect(unknown.status).toBe(404);
    expect((await api(`${ATTACH}/not-a-uuid`, { config: c, token: owner.token })).status).toBe(404);
    expect((await api(`${ATTACH}/${crypto.randomUUID()}`, { config: c, token: owner.token, method: 'PATCH' })).status).toBe(405);
  });
});

describe('Who may read and update orders', () => {
  it('needs office or studio access and order reading', async () => {
    const c = config();
    await order();
    expect((await api('/demo/staff/orders', { config: c })).status).toBe(401);
    for (const role of ['records', 'courier', 'catalogue', 'tailor']) {
      const { token } = await staffToken(c, role);
      const response = await api('/demo/staff/orders/NY-TEST-1', { config: c, token });
      expect([role, response.status]).toEqual([role, 403]);
    }
    const shopper = await customerToken(await customer());
    expect((await api('/demo/staff/orders', { config: c, token: shopper })).status).toBe(403);
    const { token } = await staffToken(c);
    const wrong = await api('/demo/staff/orders/NY-TEST-1', { config: c, token, method: 'DELETE' });
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get('Allow')).toBe('GET, HEAD');
    expect((await api('/demo/staff/orders/NY-TEST-1/workflow', { config: c, token })).headers.get('Allow')).toBe('PATCH');
  });

  it('reception records hand-over steps for its own store only', async () => {
    const c = config();
    await order();
    const unplaced = await staffToken(c, 'receptionist');
    expect(await json(await workflow(c, unplaced.token).advance('packaged'))).toEqual({ message: 'You can’t update this order.' });
    const atelier = await staffToken(c, 'receptionist', { staff_location: 'atelier' });
    const elsewhere = await workflow(c, atelier.token).advance('packaged');
    expect(elsewhere.status).toBe(403);
    expect(await json(elsewhere)).toEqual({ message: 'Reception records packing, pick-up and collection for its own store. Ask operations for anything else.' });
    const rtw = await staffToken(c, 'receptionist', { staff_location: 'rtw_store' }), desk = workflow(c, rtw.token);
    const shown = (await json<{ order: { workflow: Record<string, unknown> } }>(await api('/demo/staff/orders/NY-TEST-1', { config: c, token: rtw.token }))).order.workflow;
    expect(shown).toMatchObject({ can_manage: false, can_advance: true, can_cancel: false });
    expect((await desk.send({ action: 'note', note: 'Hello' })).status).toBe(403);
    const packed = await desk.advance('packaged');
    expect(packed.status).toBe(200);
    expect((await json<{ order: { workflow: { can_manage: boolean } } }>(packed)).order.workflow.can_manage).toBe(false);
    expect((await desk.advance('ready_collection')).status).toBe(200);
  });

  it('records a workflow update once when two staff press at the same time', async () => {
    const c = config(), { token } = await staffToken(c);
    const { id } = await order();
    const flow = workflow(c, token);
    const a = await flow.payload({ action: 'note', note: 'First' }), b = await flow.payload({ action: 'note', note: 'Second' });
    const url = '/demo/staff/orders/NY-TEST-1/workflow';
    const statuses = (await Promise.all([a, b].map(json => api(url, { config: c, token, method: 'PATCH', json })))).map(r => r.status).sort();
    expect(statuses).toEqual([200, 409]);
    const same = await flow.payload({ action: 'note', note: 'Retry' });
    const twice = await Promise.all([same, same].map(json => api(url, { config: c, token, method: 'PATCH', json })));
    expect(twice.map(r => r.status)).toEqual([200, 200]);
    expect((await events(id)).filter(e => e.title === 'Order note')).toHaveLength(2);
    expect((await orderRow())!.workflow_version).toBe(3);
  });

  it('creates one order when the same request arrives twice at once', async () => {
    const c = config(), { token } = await staffToken(c), client = await customer();
    const payload = { request_id: crypto.randomUUID(), category: 'Alterations', customer_id: client, items: [{ garment_name: 'Hem' }, { garment_name: 'Sleeves', wearer_name: 'Kofi' }] };
    const both = await Promise.all([0, 1].map(() => api('/demo/staff/orders', { config: c, token, json: payload })));
    expect(both.map(r => r.status).sort()).toEqual([200, 201]);
    const [first, second] = await Promise.all(both.map(r => json<{ reference: string }>(r)));
    expect(first.reference).toBe(second.reference);
    const row = await orderRow(first.reference);
    expect((await items(row!.id as number)).map(i => [i.garment_name, i.wearer_name, i.sort_order])).toEqual([['Hem', null, 0], ['Sleeves', 'Kofi', 1]]);
    expect(await events()).toHaveLength(1);
  });
});

describe('Ready for pick-up (OrderAlerts::readyForCourier)', () => {
  it('emails each active courier when a delivery order is packed and has no courier', async () => {
    const c = config({ MAIL_MAILER: 'microsoft-graph', MICROSOFT_GRAPH_TENANT_ID: 'tenant', MICROSOFT_GRAPH_CLIENT_ID: 'client', MICROSOFT_GRAPH_CLIENT_SECRET: 'graph-test-secret', MICROSOFT_GRAPH_SENDER: 'mail@example.test' });
    const { token } = await staffToken(c);
    const active = await staffToken(c, 'courier', { email: 'courier@example.test' });
    await staffToken(c, 'courier', { email: 'inactive@example.test', staff_active: 0 });
    await order({ fulfilment_method: 'Delivery', expected_completion_date: '2026-12-04' });
    const flow = workflow(c, token);
    await flow.ready();
    expect((await flow.advance('packaged')).status).toBe(200);
    const jobs = batched(c);
    expect(jobs).toEqual([expect.objectContaining({ type: 'order.courier-ready', userId: active.id })]);
    const { messages, calls } = await drain(c, jobs);
    expect(messages[0].ack).toHaveBeenCalled();
    const mail = graphBody(calls[0]);
    expect(mail).toContain('To: courier@example.test');
    expect(mail).toContain('This order is packed and ready.');
    expect(mail).toContain('https://staff.example.test/deliveries');
    expect(mail).toContain('4 December 2026');
  });

  it('stays quiet for collection orders and when a courier is already assigned', async () => {
    const c = config({ MAIL_MAILER: 'microsoft-graph' }), { token } = await staffToken(c);
    await staffToken(c, 'courier');
    await order();
    const flow = workflow(c, token);
    await flow.ready();
    await flow.advance('packaged');
    expect(batched(c)).toHaveLength(0);
  });
});
