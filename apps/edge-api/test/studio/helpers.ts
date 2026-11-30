import type { Env } from '../../src/env';
import { api, config, demoCustomer, json, staffToken } from '../orders/helpers';

/** Response and request bodies are read loosely in these tests, as PHPUnit's JSON paths do. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Body = any;

/** DemoStudioSaleTest::catalogue: one product with one Olive Cotton size M. */
export function catalogue(quantity = 4): Record<string, Body> {
  return {
    inventory: {
      products: [{ id: 'clover', name: 'Red Clover Set', type: 'Two-piece sets', price: 19.99, photo: '/navy.jpg', gallery: ['/navy.jpg'] }],
      variants: [{ id: 'olive-m', productId: 'clover', colour: 'Olive', fabric: 'Cotton', size: 'M', sku: 'RC-OL-M', quantity, reorderAt: 2 }],
      visuals: { '["clover","olive","cotton"]': { gallery: ['/olive.jpg'] } }, movements: [],
    },
    collections: [],
  };
}
export type Till = { c: Env; token: string; id: number; sale: Record<string, Body> };
/** DemoStudioSaleTest::prepare: a signed-in owner, the demo customer, the catalogue and a ready cash sale. */
export async function prepare(quantity = 4, role = 'owner'): Promise<Till> {
  const c = config(), { token, id } = await staffToken(c, role, { name: 'Akosua Owner' });
  const customer = await demoCustomer();
  const initialized = await api('/demo/staff/studio/catalogue/initialize', { config: c, token, json: catalogue(quantity) });
  if (initialized.status !== 200) throw new Error('initialize failed: ' + await initialized.text());
  if ((await json<Body>(initialized)).inventory.products[0].photo !== '/navy.jpg') throw new Error('initialize lost the photo');
  return {
    c, token, id, sale: {
      request_id: crypto.randomUUID(), customer_id: customer, lines: [{ variantId: 'olive-m', quantity: 1 }],
      revision: 1, total_minor: 1999, payment_method: 'cash', tendered_minor: 2000, payment_confirmed: true, handover: 'collection', handover_confirmed: false,
    },
  };
}
export const post = (till: Till, path: string, body: unknown) => api(path, { config: till.c, token: till.token, json: body });
export const get = (till: Till, path: string, query?: Record<string, string>) => api(path, { config: till.c, token: till.token, query });
export const sell = (till: Till, body: Record<string, unknown> = till.sale) => post(till, '/demo/staff/studio/sales', body);
export const saveCatalogue = (till: Till, body: Record<string, unknown>) => post(till, '/demo/staff/studio/catalogue', body);
export const shared = async (till: Till) => json<Body>(await get(till, '/demo/staff/studio/catalogue'));
