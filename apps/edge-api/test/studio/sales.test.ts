import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { api, json, orderRow, staffToken } from '../orders/helpers';
import { catalogue, get, post, prepare, saveCatalogue, sell, shared } from './helpers';
import type { Body } from './helpers';

// DemoStudioSaleTest, plus checks for what D1 changes: concurrent tills, the guarded stock decrement and the list.
const count = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
const errors = async (response: Response) => Object.keys((await json<{ errors?: Record<string, string[]> }>(response)).errors ?? {});

describe('Studio sales', () => {
  it('records a cash sale with the right variant, receipt, order, stock and change, once', async () => {
    const till = await prepare();
    const data: Record<string, Body> = { ...till.sale, lines: [{ variantId: 'olive-m', quantity: 3 }], total_minor: 5997, tendered_minor: 6000 };
    const quote = await post(till, '/demo/staff/studio/sales/quote', { customer_id: data.customer_id, lines: data.lines });
    expect(quote.status).toBe(200);
    expect(await json(quote)).toMatchObject({ total_minor: 5997, lines: [{ photo: '/olive.jpg' }] });
    const response = await sell(till, data);
    expect(response.status).toBe(201);
    const { receipt } = await json<Body>(response);
    expect(receipt.reference).toBe('RTW-1001');
    expect([receipt.change_minor, receipt.lines[0].sku]).toEqual([3, 'RC-OL-M']);
    const again = await sell(till, data);
    expect([again.status, (await json<Body>(again)).replayed, (await json<Body>(again)).receipt.reference]).toEqual([200, true, receipt.reference]);
    expect([await count('studio_sales'), await count('orders')]).toEqual([1, 1]);
    expect(await orderRow(receipt.reference)).toMatchObject({ customer_id: data.customer_id, category: 'Ready-to-Wear', source: 'studio', payment_status: 'Paid', completed_at: null });
    const after = await shared(till);
    expect([after.inventory.variants[0].quantity, after.inventory.movements.length, after.revision]).toEqual([1, 1, 2]);
    const orders = await json<Body>(await api('/demo/orders', { config: till.c }));
    expect(orders.orders[0]).toMatchObject({ reference: receipt.reference, payment_status: 'Paid', source: 'studio' });
    expect((await json<Body>(await get(till, `/demo/staff/studio/sales/${data.request_id}`))).receipt.total_minor).toBe(5997);
    expect((await sell(till, { ...data, tendered_minor: 7000 })).status).toBe(409);
  });

  it('never oversells between competing checkouts, and a stale office save cannot restore sold stock', async () => {
    const till = await prepare(1);
    expect((await sell(till)).status).toBe(201);
    expect((await sell(till, { ...till.sale, request_id: crypto.randomUUID() })).status).toBe(422);
    expect((await saveCatalogue(till, { ...catalogue(1), revision: 1 })).status).toBe(409);
    const initialized = await post(till, '/demo/staff/studio/catalogue/initialize', catalogue(99));
    expect([initialized.status, (await json<Body>(initialized)).inventory.variants[0].quantity]).toEqual([200, 0]);
    expect([await count('orders'), await count('studio_sales')]).toEqual([1, 1]);
  });

  it('sells the last piece to exactly one of two tills checking out at the same moment', async () => {
    const till = await prepare(1);
    const other = await staffToken(till.c, 'receptionist', { staff_location: 'rtw_store' });
    const [a, b] = await Promise.all([
      sell(till), api('/demo/staff/studio/sales', { config: till.c, token: other.token, json: { ...till.sale, request_id: crypto.randomUUID() } }),
    ]);
    expect([a.status, b.status].filter(status => status === 201)).toHaveLength(1);
    expect([409, 422]).toContain([a.status, b.status].find(status => status !== 201));
    const stock = await env.DB.prepare("SELECT quantity FROM catalogue_stock WHERE id='olive-m'").first<{ quantity: number }>();
    expect([stock!.quantity, await count('orders'), await count('studio_sales'), await count('catalogue_movements')]).toEqual([0, 1, 1, 1]);
  });

  it('undoes the whole sale if a stock decrement does not apply', async () => {
    const till = await prepare(2);
    // Stock taken inside the same write (a trigger stands in for anything that changes it unseen): the batch is refused whole.
    const trigger = "CREATE TRIGGER take_stock AFTER UPDATE OF revision ON studio_catalogues BEGIN UPDATE catalogue_stock SET quantity=0 WHERE id='olive-m'; END";
    await env.DB.prepare(trigger).run();
    expect((await sell(till)).status).toBe(409);
    await env.DB.prepare('DROP TRIGGER take_stock').run();
    expect([await count('orders'), await count('studio_sales'), await count('catalogue_movements')]).toEqual([0, 0, 0]);
    expect((await shared(till)).revision).toBe(1);
  });

  it('prices on the server and needs a fresh review after a newer catalogue revision', async () => {
    const till = await prepare();
    expect((await sell(till, { ...till.sale, total_minor: 100 })).status).toBe(409);
    const updated = catalogue();
    updated.inventory.products[0].price = 25;
    expect((await saveCatalogue(till, { ...updated, revision: 1 })).status).toBe(200);
    expect((await sell(till)).status).toBe(409);
    expect(await count('studio_sales')).toBe(0);
    expect((await shared(till)).inventory.variants[0].quantity).toBe(4);
  });

  it('needs a verified mobile-money reference and refuses a duplicate payment', async () => {
    const till = await prepare();
    const data: Record<string, unknown> = { ...till.sale, payment_method: 'mobile-money', payment_reference: 'mtn-12345' };
    delete data.tendered_minor;
    const first = await sell(till, data);
    expect(first.status).toBe(201);
    expect((await json<Body>(first)).receipt).toMatchObject({ payment_reference: 'MTN-12345', change_minor: 0 });
    expect((await sell(till, { ...data, revision: 2, request_id: crypto.randomUUID(), payment_reference: 'MTN-12345' })).status).toBe(409);
    expect(await count('studio_sales')).toBe(1);
    expect((await json<Body>(await get(till, '/demo/staff/studio/sales', { search: 'mtn-12345' }))).total).toBe(1);
  });

  it('marks a take-away collected only after the handover is confirmed', async () => {
    const till = await prepare();
    const data = { ...till.sale, handover: 'take-away' };
    const refused = await sell(till, data);
    expect([refused.status, await errors(refused)]).toEqual([422, ['handover_confirmed']]);
    const response = await sell(till, { ...data, handover_confirmed: true });
    expect(response.status).toBe(201);
    const order = (await orderRow((await json<Body>(response)).receipt.reference))!;
    expect(order.completed_at).not.toBeNull();
    expect(order.workflow_stage).toBe('collected');
    expect(await env.DB.prepare("SELECT 1 FROM order_events WHERE order_id=? AND title='Collected'").bind(order.id).first()).not.toBeNull();
  });

  it('turns a paid sale with a piece to alter into an alteration for production', async () => {
    const till = await prepare();
    const lines = [{ variantId: 'olive-m', quantity: 1, alteration: 'Shorten sleeves 2cm' }];
    const takeAway = await sell(till, { ...till.sale, lines, handover: 'take-away', handover_confirmed: true });
    expect([takeAway.status, await errors(takeAway)]).toEqual([422, ['handover']]);
    const response = await sell(till, { ...till.sale, lines });
    expect(response.status).toBe(201);
    const { receipt } = await json<Body>(response);
    expect(receipt.alteration).toBe('Red Clover Set · Olive · Cotton · Size M: Shorten sleeves 2cm');
    const order = (await orderRow(receipt.reference))!;
    expect(order).toMatchObject({ category: 'Alterations', original_category: 'Ready-to-Wear', payment_status: 'Paid', completed_at: null, workflow_stage: 'received' });
    expect(String(order.specifications)).toContain('Shorten sleeves 2cm');
    expect(await env.DB.prepare("SELECT client_visible FROM order_events WHERE order_id=? AND title='Needs alteration'").bind(order.id).first()).toEqual({ client_visible: 0 });
    expect(await env.DB.prepare('SELECT order_id FROM studio_sales WHERE id=?').bind(till.sale.request_id).first()).toEqual({ order_id: order.id });
    // The front desk can send it straight to production: the alteration is already described.
    expect((await post(till, `/demo/staff/orders/${receipt.reference}/send-to-production`, {})).status).toBe(200);
    expect((await orderRow(receipt.reference))!.workflow_stage).toBe('in_production');
  });

  it('keeps a blank alteration note an ordinary sale', async () => {
    const till = await prepare();
    const response = await sell(till, { ...till.sale, lines: [{ variantId: 'olive-m', quantity: 1, alteration: '  ' }], handover: 'take-away', handover_confirmed: true });
    expect(response.status).toBe(201);
    const { receipt } = await json<Body>(response);
    expect(receipt.alteration).toBeNull();
    expect((await orderRow(receipt.reference))!.category).toBe('Ready-to-Wear');
  });

  it('keeps a delivery open and the saved receipt unchanged by later catalogue edits', async () => {
    const till = await prepare();
    expect((await sell(till, { ...till.sale, handover: 'delivery', instructions: 'Deliver to the reception desk.' })).status).toBe(201);
    const updated = catalogue(3);
    updated.inventory.products[0].price = 50;
    expect((await saveCatalogue(till, { ...updated, revision: 2 })).status).toBe(200);
    expect((await json<Body>(await get(till, `/demo/staff/studio/sales/${till.sale.request_id}`))).receipt.total_minor).toBe(1999);
    expect(await env.DB.prepare("SELECT 1 FROM orders WHERE fulfilment_method='Delivery' AND completed_at IS NULL AND handover_instructions='Deliver to the reception desk.'").first()).not.toBeNull();
  });

  it('keeps the gallery of a fabric-only variant and sells it', async () => {
    const till = await prepare();
    const fabricOnly = catalogue();
    Object.assign(fabricOnly.inventory.variants[0], { colour: '', fabric: 'Pinstripe cotton' });
    fabricOnly.inventory.visuals = { '["clover","","pinstripe cotton"]': { gallery: ['/pinstripe.jpg'] } };
    const saved = await saveCatalogue(till, { ...fabricOnly, revision: 1 });
    expect([saved.status, (await json<Body>(saved)).inventory.variants[0].colour]).toEqual([200, '']);
    const sold = await sell(till, { ...till.sale, revision: 2 });
    expect(sold.status).toBe(201);
    expect((await json<Body>(sold)).receipt.lines[0]).toMatchObject({ photo: '/pinstripe.jpg', fabric: 'Pinstripe cotton' });
  });

  it('saves the office shop details and shows them in the public catalogue', async () => {
    const till = await prepare();
    const detailed = catalogue();
    Object.assign(detailed.inventory.products[0], { description: 'Linen two-piece.', section: 'women', isNew: true, offerPrice: 15, sizing: ['shirt', 'trousers'] });
    Object.assign(detailed.inventory.visuals['["clover","olive","cotton"]'], { swatch: '#556b2f', group: 'brown' });
    const saved = await json<Body>(await saveCatalogue(till, { ...detailed, revision: 1 }));
    expect([saved.inventory.products[0].section, saved.inventory.visuals['["clover","olive","cotton"]'].group]).toEqual(['women', 'brown']);
    const shop = await json<Body>(await api('/shop/catalogue', { config: till.c }));
    expect(shop.products[0]).toMatchObject({ description: 'Linen two-piece.', section: 'women', isNew: true, offerPriceMinor: 1500, sizing: ['shirt', 'trousers'] });
    expect(shop.products[0].colours[0]).toMatchObject({ swatch: '#556b2f', group: 'brown' });
  });

  it('refuses unknown shop sections, sizing, colour groups and swatches', async () => {
    const till = await prepare();
    for (const [list, key, value] of [['products', 'section', 'kids'], ['products', 'sizing', ['hat']], ['visuals', 'group', 'purple'], ['visuals', 'swatch', 'red']] as const) {
      const changed = catalogue();
      if (list === 'products') changed.inventory.products[0][key] = value;
      else changed.inventory.visuals['["clover","olive","cotton"]'][key] = value;
      expect((await saveCatalogue(till, { ...changed, revision: 1 })).status, key).toBe(422);
    }
  });

  const invalid: [string, Record<string, unknown>, string][] = [
    ['insufficient cash', { tendered_minor: 1900 }, 'tendered_minor'],
    ['unconfirmed payment', { payment_confirmed: false }, 'payment_confirmed'],
    ['missing transfer reference', { payment_method: 'mobile-money' }, 'payment_reference'],
    ['missing delivery address', { handover: 'delivery' }, 'instructions'],
    ['unknown method', { payment_method: 'crypto' }, 'payment_method'],
    ['non-positive quantity', { lines: [{ variantId: 'olive-m', quantity: 0 }] }, 'lines.0.quantity'],
    ['repeated variant', { lines: [{ variantId: 'olive-m', quantity: 1 }, { variantId: 'olive-m', quantity: 1 }] }, 'lines.0.variantId'],
  ];
  for (const [name, changes, field] of invalid) {
    it(`refuses an invalid payment (${name}) without an order or stock change`, async () => {
      const till = await prepare();
      const response = await sell(till, { ...till.sale, ...changes });
      expect(response.status).toBe(422);
      expect(await errors(response)).toContain(field);
      expect([await count('studio_sales'), await count('orders')]).toEqual([0, 0]);
      expect((await shared(till)).inventory.variants[0].quantity).toBe(4);
    });
  }

  it('cannot sell imported stock that has not been counted, even with a quantity', async () => {
    const till = await prepare();
    const imported = catalogue();
    imported.inventory.variants[0].stockVerified = false;
    Object.assign(imported.inventory.products[0], { wordpressId: 25, sourceUrl: 'https://rtw.thenyatelier.com/product/test/', description: 'A real source description.' });
    const saved = await json<Body>(await saveCatalogue(till, { ...imported, revision: 1 }));
    expect([saved.inventory.variants[0].stockVerified, saved.inventory.products[0].wordpressId]).toEqual([false, 25]);
    const refused = await post(till, '/demo/staff/studio/sales/quote', till.sale);
    expect([refused.status, await errors(refused)]).toEqual([422, ['lines']]);
    expect(await count('studio_sales')).toBe(0);
    imported.inventory.variants[0].stockVerified = true;
    expect((await saveCatalogue(till, { ...imported, revision: 2 })).status).toBe(200);
    expect((await post(till, '/demo/staff/studio/sales/quote', till.sale)).status).toBe(200);
  });

  it('refuses invalid prices; sales work for staff and the catalogue reads without demo mode', async () => {
    const till = await prepare();
    const invalid = catalogue();
    invalid.inventory.products[0].price = -10;
    expect((await saveCatalogue(till, { ...invalid, revision: 1 })).status).toBe(422);
    expect((await sell(till)).status).toBe(201);
    expect((await get(till, '/demo/staff/studio/sales')).status).toBe(200);
    expect((await api('/demo/staff/studio/catalogue', { config: { ...till.c, NY_DEMO_API_ENABLED: 'false' }, token: till.token })).status).toBe(200);
    expect(await count('studio_sales')).toBe(1);
  });

  it('lists receipts newest first, twenty to a page, and finds them by customer name', async () => {
    const till = await prepare(30);
    for (let i = 0; i < 21; i++) expect((await sell(till, { ...till.sale, request_id: crypto.randomUUID(), revision: i + 1 })).status).toBe(201);
    const first = await json<Body>(await get(till, '/demo/staff/studio/sales'));
    expect([first.sales.length, first.page, first.pages, first.total]).toEqual([20, 1, 2, 21]);
    const second = await json<Body>(await get(till, '/demo/staff/studio/sales', { page: '2' }));
    expect([second.sales.length, second.page]).toEqual([1, 2]);
    expect((await json<Body>(await get(till, '/demo/staff/studio/sales', { search: 'nobody_%' }))).total).toBe(0);
    const name = (await env.DB.prepare('SELECT name FROM customers WHERE id=?').bind(till.sale.customer_id).first<{ name: string }>())!.name;
    expect((await json<Body>(await get(till, '/demo/staff/studio/sales', { search: name.slice(0, 6).toUpperCase() }))).total).toBe(21);
    expect((await get(till, '/demo/staff/studio/sales', { page: '0' })).status).toBe(422);
  });

  it('checks sign-in, permissions, missing sales and methods', async () => {
    const till = await prepare();
    expect((await api('/demo/staff/studio/sales', { config: till.c })).status).toBe(401);
    const courier = await staffToken(till.c, 'courier');
    expect((await api('/demo/staff/studio/sales', { config: till.c, token: courier.token })).status).toBe(403);
    const catalogueManager = await staffToken(till.c, 'catalogue');
    expect((await api('/demo/staff/studio/sales', { config: till.c, token: catalogueManager.token })).status).toBe(403);
    expect((await api('/demo/staff/studio/catalogue', { config: till.c, token: catalogueManager.token })).status).toBe(200);
    const reception = await staffToken(till.c, 'receptionist');
    expect((await api('/demo/staff/studio/catalogue', { config: till.c, token: reception.token, json: { ...catalogue(), revision: 1 } })).status).toBe(403);
    const missing = await get(till, `/demo/staff/studio/sales/${crypto.randomUUID()}`);
    expect([missing.status, (await json(missing)).message]).toEqual([404, 'No completed sale was found for this checkout.']);
    expect((await get(till, '/demo/staff/studio/sales/not-a-uuid')).status).toBe(404);
    const wrong = await get(till, '/demo/staff/studio/sales/quote');
    expect([wrong.status, wrong.headers.get('Allow')]).toEqual([405, 'POST']);
    expect((await api('/demo/staff/studio/catalogue', { config: till.c, token: till.token, method: 'DELETE' })).status).toBe(405);
  });

  it('answers 409 until the shared catalogue exists', async () => {
    const till = await prepare();
    await env.DB.prepare('DELETE FROM studio_catalogues').run();
    const quote = await post(till, '/demo/staff/studio/sales/quote', till.sale);
    expect([quote.status, (await json(quote)).message]).toEqual([409, 'The shared catalogue is not ready. Refresh NY Studio.']);
    expect(await json(await get(till, '/demo/staff/studio/catalogue'))).toEqual({ initialized: false });
  });
});
