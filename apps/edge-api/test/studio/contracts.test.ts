import { env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import type { Env } from '../../src/env';
import { writeCatalogue, type Catalogue } from '../../src/modules/studio/catalogue';
import shapes from '../fixtures/studio-contract-shapes.json';
import { scrub } from '../public/helpers';
import { api, json, staffToken } from '../orders/helpers';
import { catalogue, post, prepare, saveCatalogue, sell } from './helpers';

const matched = new Set<number>();
/** Every object's sorted key list, with the type of each value: "key:type". */
function vocabulary(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach(item => vocabulary(item, out));
  else if (value && typeof value === 'object') {
    out.add(Object.entries(value).map(([k, v]) => k + ':' + (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)).sort().join(','));
    Object.values(value).forEach(v => vocabulary(v, out));
  }
  return out;
}
const fits = (mine: string, known: Set<string>) => {
  const parts = mine.split(',');
  return [...known].some(entry => {
    const theirs = entry.split(',');
    return theirs.length === parts.length && parts.every((part, i) => {
      const [k, t] = part.split(':'), [k2, t2] = theirs[i].split(':');
      return k === k2 && (t === t2 || t === 'null' || t2 === 'null');
    });
  });
};
// Catalogue keys are data (visual keys, error keys), scrubbed the same way on both sides.
const KNOWN = vocabulary(shapes.map(shape => shape.body));
const scrubKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(scrubKeys);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k.startsWith('[') ? '<redacted-key>' : k, scrubKeys(v)]));
  return value;
};
function compatible(mine: unknown, recordings: unknown[]): boolean {
  const top = (value: unknown) => JSON.stringify(Object.keys(value as object).sort());
  return recordings.some(r => top(r) === top(mine)) && [...vocabulary(mine)].every(entry => fits(entry, KNOWN));
}
async function recorded(response: Response, route: string, method = 'GET') {
  const body = scrubKeys(scrub(await response.clone().json()));
  const candidates = shapes.map((shape, index) => ({ shape, index })).filter(({ shape }) => shape.route === route && shape.method === method && shape.status === response.status);
  expect(candidates.length, `${method} ${route} ${response.status}`).toBeGreaterThan(0);
  expect(compatible(body, candidates.map(({ shape }) => shape.body)), `${method} ${route} ${response.status} ${JSON.stringify(body).slice(0, 400)}`).toBe(true);
  for (const { shape, index } of candidates) if (JSON.stringify(shape.body) === JSON.stringify(body)) matched.add(index);
}
const S = '/api/demo/staff/studio';
it('matches recorded catalogue, sale, transfer and size-chart shapes', async () => {
  const till = await prepare();
  await recorded(await api('/demo/staff/studio/catalogue', { config: till.c, token: till.token }), S + '/catalogue');
  await recorded(await post(till, '/demo/staff/studio/catalogue/initialize', catalogue()), S + '/catalogue/initialize', 'POST');
  await recorded(await post(till, '/demo/staff/studio/sales/quote', { customer_id: till.sale.customer_id, lines: till.sale.lines }), S + '/sales/quote', 'POST');
  await recorded(await sell(till), S + '/sales', 'POST');
  await recorded(await sell(till), S + '/sales', 'POST');
  await recorded(await sell(till, { ...till.sale, request_id: crypto.randomUUID(), revision: 2, handover: 'delivery', instructions: 'Reception desk' }), S + '/sales', 'POST');
  await recorded(await sell(till, { ...till.sale, request_id: crypto.randomUUID(), total_minor: 5 }), S + '/sales', 'POST');
  for (const changes of [{ tendered_minor: 1900 }, { payment_confirmed: false }, { payment_method: 'mobile-money' }, { handover: 'delivery' }, { payment_method: 'crypto' },
    { lines: [{ variantId: 'olive-m', quantity: 0 }] }, { lines: [{ variantId: 'olive-m', quantity: 1 }, { variantId: 'olive-m', quantity: 1 }] }, { handover: 'take-away' },
    { handover: 'take-away', handover_confirmed: true, lines: [{ variantId: 'olive-m', quantity: 1, alteration: 'Hem' }] }]) {
    await recorded(await sell(till, { ...till.sale, request_id: crypto.randomUUID(), revision: 3, total_minor: 1999, ...changes }), S + '/sales', 'POST');
  }
  await recorded(await api('/demo/staff/studio/sales', { config: till.c, token: till.token }), S + '/sales');
  await recorded(await api(`/demo/staff/studio/sales/${till.sale.request_id}`, { config: till.c, token: till.token }), S + '/sales/{id}');
  await recorded(await api('/demo/staff/studio/catalogue', { config: till.c, token: till.token }), S + '/catalogue');
  await recorded(await saveCatalogue(till, { ...catalogue(), revision: 1 }), S + '/catalogue', 'POST');
  const detailed = catalogue();
  Object.assign(detailed.inventory.products[0], { description: 'Linen', section: 'women', isNew: true, offerPrice: 15, sizing: ['shirt', 'trousers'] });
  await recorded(await saveCatalogue(till, { ...detailed, revision: 3 }), S + '/catalogue', 'POST');
  const invalid = catalogue();
  invalid.inventory.products[0].price = -10;
  await recorded(await saveCatalogue(till, { ...invalid, revision: 4 }), S + '/catalogue', 'POST');
  const uncounted = catalogue();
  uncounted.inventory.variants[0].stockVerified = false;
  await saveCatalogue(till, { ...uncounted, revision: 4 });
  await recorded(await post(till, '/demo/staff/studio/sales/quote', till.sale), S + '/sales/quote', 'POST');

  // Transfers.
  const hosted: Catalogue = { inventory: { products: [{ id: 'shop-ember', name: 'Ember', type: 'Kaftans', price: 900 }], variants: [], visuals: [], movements: [] }, collections: [] };
  await env.DB.prepare('DELETE FROM studio_catalogues').run();
  await writeCatalogue(env as Env, hosted, null);
  const photo = 'https://rtw.thenyatelier.com/wp-content/uploads/2026/11/set.jpg';
  const transfer = { format: 'ny-atelier-catalogue-transfer', version: 1, source: 'https://rtw.thenyatelier.com',
    products: [{ id: 'shop-ember', name: 'Ember', type: 'Kaftans', price: 950, wordpressId: 31648, photo }, { id: 'wp-rtw-25', name: 'Night', type: 'Sets', price: 1, wordpressId: 25 }],
    variants: [{ id: 'wp-rtw-variation-3', productId: 'wp-rtw-25', colour: 'As shown', size: 'M', sku: 'WP-RTW-3' }], visuals: [] };
  const owner = await staffToken(till.c, 'owner');
  const T = (body: unknown, token = owner.token, path = '/demo/staff/studio/catalogue/transfer') => api(path, { config: till.c, token, json: body });
  await recorded(await T({ transfer, apply: false }), S + '/catalogue/transfer', 'POST');
  await recorded(await T({ transfer, apply: true, revision: 9 }), S + '/catalogue/transfer', 'POST');
  await recorded(await T({ transfer: { ...transfer, format: 'x' }, apply: false }), S + '/catalogue/transfer', 'POST');
  await recorded(await T({ transfer: { ...transfer, products: [{ ...transfer.products[1], photo: 'https://example.com/a.jpg' }] }, apply: false }), S + '/catalogue/transfer', 'POST');
  await recorded(await T({ transfer, apply: false }, (await staffToken(till.c, 'receptionist')).token), S + '/catalogue/transfer', 'POST');
  await recorded(await T({ transfer, apply: false }, ''), S + '/catalogue/transfer', 'POST');
  const applied = await json<{ backup: number }>(await T({ transfer, apply: true, revision: 1 }));
  await recorded(await T({ transfer, apply: true, revision: 2 }), S + '/catalogue/transfer', 'POST');
  await recorded(await T({}, owner.token, `/demo/staff/studio/catalogue/transfer/${applied.backup}/undo`), S + '/catalogue/transfer/{backup}/undo', 'POST');
  await recorded(await T({}, owner.token, `/demo/staff/studio/catalogue/transfer/${applied.backup}/undo`), S + '/catalogue/transfer/{backup}/undo', 'POST');

  // Size charts.
  const publication = { version: '1.0', revision: 0, charts: [{ id: 'chart', gender: 'men', category: 'trousers', rows: [] }], products: { ember: { gender: 'men', category: 'trousers', chartId: 'chart' } }, collections: {} };
  const put = (body: unknown, token?: string) => api('/demo/staff/size-charts', { config: till.c, token, method: 'PUT', json: body });
  await recorded(await put({ revision: 0, publication }, owner.token), '/api/demo/staff/size-charts', 'PUT');
  await recorded(await put({ revision: 0, publication }, owner.token), '/api/demo/staff/size-charts', 'PUT');
  await recorded(await put({ revision: 1, publication: { ...publication, products: [] } }, owner.token), '/api/demo/staff/size-charts', 'PUT');
  await recorded(await put({ revision: 1, publication }, (await staffToken(till.c, 'receptionist')).token), '/api/demo/staff/size-charts', 'PUT');
  await recorded(await put({ revision: 1, publication }), '/api/demo/staff/size-charts', 'PUT');
  // Several responses are byte-for-byte the recorded Laravel shapes, not only compatible with them.
  expect(matched.size).toBeGreaterThanOrEqual(12);
});
