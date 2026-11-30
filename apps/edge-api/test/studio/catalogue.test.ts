import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { Env } from '../../src/env';
import { loadCatalogue, phpArrays, writeCatalogue, type Catalogue } from '../../src/modules/studio/catalogue';
import { api, config, json, staffToken } from '../orders/helpers';
import type { Body } from './helpers';

// CatalogueTransferTest and SizeChartPublicationTest, plus the split-table storage giving back what was saved.
const URL_ = '/demo/staff/studio/catalogue/transfer';
const SITE = 'https://rtw.thenyatelier.com';
const PHOTO = SITE + '/wp-content/uploads/2026/11/set.jpg';

/** The hosted catalogue: one product staff have already renamed and counted. */
const hosted = (): Catalogue => ({
  inventory: {
    products: [{ id: 'shop-ember', name: 'Ember (renamed by staff)', type: 'Kaftans', price: 900, photo: '/ember.jpg', gallery: ['/ember.jpg'] }],
    variants: [{ id: 'ember-black-m', productId: 'shop-ember', colour: 'Black', size: 'M', sku: 'EM-BL-M', quantity: 5, reorderAt: 2 }],
    visuals: [], movements: [{ id: 'm1', variantId: 'ember-black-m', change: 5, reason: 'Received', note: 'Count', occurredAt: '2026-11-20T10:00:00Z' }],
  },
  collections: [{ id: 'keep', title: 'Keep this', description: '', photos: [], productIds: ['shop-ember'], featured: true, order: 1 }],
});
/** CatalogueTransfer::export of the local catalogue in CatalogueTransferTest. */
const transfer = () => ({
  format: 'ny-atelier-catalogue-transfer', version: 1, source: SITE, exported_at: '2026-11-30T09:00:00+00:00',
  products: [
    { id: 'shop-ember', name: 'Ember', type: 'Kaftans', price: 950, wordpressId: 31648, sourceUrl: SITE + '/product/ember/', photo: PHOTO, gallery: [PHOTO] },
    { id: 'wp-rtw-25', name: 'Night Mosaic', type: 'Two-piece sets', price: 1200, wordpressId: 25, description: 'Printed set.', photo: PHOTO, gallery: [PHOTO] },
  ],
  variants: [
    { id: 'wp-rtw-variation-1', productId: 'shop-ember', colour: 'Black', size: 'M', sku: 'WP-RTW-1', reorderAt: 2 },
    { id: 'wp-rtw-variation-2', productId: 'shop-ember', colour: 'Black', size: 'L', sku: 'WP-RTW-2', reorderAt: 2 },
    { id: 'wp-rtw-variation-3', productId: 'wp-rtw-25', colour: 'As shown', size: 'M', sku: 'WP-RTW-3', reorderAt: 2 },
  ],
  visuals: [{ productId: 'wp-rtw-25', colour: 'as shown', fabric: '', gallery: [PHOTO] }],
});
async function setUpHosted(revision = 7) {
  await writeCatalogue(env as Env, hosted(), null);
  await env.DB.prepare('UPDATE studio_catalogues SET revision=? WHERE id=1').bind(revision).run();
}
const payload = async () => { const loaded = (await loadCatalogue(env as Env))!; return phpArrays(loaded.catalogue); };
const owner = async (c: Env) => (await staffToken(c, 'owner'));
const send = (c: Env, token: string, body: unknown, path = URL_) => api(path, { config: c, token, json: body });

describe('Catalogue transfer', () => {
  it('previews without changes, then adds only new items as not counted', async () => {
    await setUpHosted();
    const c = config(), { token, id } = await owner(c);
    const preview = await send(c, token, { transfer: transfer(), apply: false });
    expect(preview.status).toBe(200);
    expect(await json(preview)).toEqual({ revision: 7, summary: { added_products: 1, added_sizes: 2, added_photo_sets: 1, kept_products: ['Ember (renamed by staff)'], skipped_sizes: 1 } });
    expect(await payload()).toEqual(phpArrays(hosted()));

    const applied = await send(c, token, { transfer: transfer(), apply: true, revision: 7 });
    expect([applied.status, (await json(applied)).revision]).toEqual([200, 8]);
    expect(applied.headers.get('Cache-Control')).toContain('no-store');
    const { backup } = await json<{ backup: number }>(applied);
    const catalogue = await payload() as Catalogue;
    const products = new Map(catalogue.inventory.products.map(p => [p.id, p])), variants = new Map(catalogue.inventory.variants.map(v => [v.id, v]));
    expect(products.get('shop-ember')).toEqual(hosted().inventory.products[0]);
    expect(products.get('wp-rtw-25')!.name).toBe('Night Mosaic');
    expect(products.has('local-only')).toBe(false);
    expect(variants.get('ember-black-m')!.quantity).toBe(5);
    expect(variants.has('wp-rtw-variation-1')).toBe(false);
    expect(variants.get('wp-rtw-variation-2')).toMatchObject({ productId: 'shop-ember', quantity: 0, stockVerified: false });
    expect(variants.get('wp-rtw-variation-3')).toMatchObject({ quantity: 0, stockVerified: false });
    expect((catalogue.inventory.visuals as Record<string, { gallery: string[] }>)['["wp-rtw-25","as shown",""]'].gallery).toEqual([PHOTO]);
    expect(catalogue.inventory.movements).toEqual(hosted().inventory.movements);
    expect(catalogue.collections).toEqual(hosted().collections);
    const row = await env.DB.prepare('SELECT * FROM studio_catalogue_backups WHERE id=?').bind(backup).first<Record<string, unknown>>();
    expect(row).toMatchObject({ revision_before: 7, revision_after: 8, created_by: id });
    // The snapshot is in R2, not in the D1 row.
    expect(await (await env.MEDIA.get(String(row!.payload_key)))!.json()).toEqual(phpArrays(hosted()));

    const nothing = await send(c, token, { transfer: transfer(), apply: true, revision: 8 });
    expect([nothing.status, (await json(nothing)).message]).toEqual([422, 'Nothing new to add. These products are already in the catalogue.']);
  });

  it('undoes an import only while nothing else has been saved', async () => {
    await setUpHosted();
    const c = config(), { token } = await owner(c);
    const { backup } = await json<{ backup: number }>(await send(c, token, { transfer: transfer(), apply: true, revision: 7 }));
    const undone = await send(c, token, {}, `${URL_}/${backup}/undo`);
    expect([undone.status, await json(undone)]).toEqual([200, { revision: 9 }]);
    expect(await payload()).toEqual(phpArrays(hosted()));
    expect((await send(c, token, {}, `${URL_}/${backup}/undo`)).status).toBe(409);

    const { backup: again } = await json<{ backup: number }>(await send(c, token, { transfer: transfer(), apply: true, revision: 9 }));
    await env.DB.prepare('UPDATE studio_catalogues SET revision=revision+1 WHERE id=1').run();
    expect((await send(c, token, {}, `${URL_}/${again}/undo`)).status).toBe(409);
    expect(((await payload()) as Catalogue).inventory.products.find(p => p.id === 'wp-rtw-25')!.name).toBe('Night Mosaic');
    expect((await send(c, token, {}, `${URL_}/999999/undo`)).status).toBe(404);
    expect((await send(c, token, {}, `${URL_}/abc/undo`)).status).toBe(404);
  });

  it('refuses a stale revision without changes', async () => {
    await setUpHosted();
    const c = config(), { token } = await owner(c);
    expect((await send(c, token, { transfer: transfer(), apply: true, revision: 6 })).status).toBe(409);
    expect(await payload()).toEqual(phpArrays(hosted()));
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM studio_catalogue_backups').first<{ n: number }>())!.n).toBe(0);
  });

  it('lets only team managers import, and photos must come from the WordPress site', async () => {
    await setUpHosted();
    const c = config();
    const reception = await staffToken(c, 'receptionist');
    expect((await send(c, reception.token, { transfer: transfer(), apply: false })).status).toBe(403);
    const { token } = await owner(c);
    const foreign = transfer();
    foreign.products[1].gallery = ['https://example.com/wp-content/uploads/x.jpg'];
    const photos = await send(c, token, { transfer: foreign, apply: false });
    expect([photos.status, (await json(photos)).errors]).toEqual([422, { transfer: ['Photos must be links to rtw.thenyatelier.com uploads.'] }]);
    const format = await send(c, token, { transfer: { ...transfer(), format: 'something-else' }, apply: false });
    expect([format.status, (await json(format)).errors]).toEqual([422, { format: ['The selected format is invalid.'] }]);
    const sku = transfer();
    sku.variants[1].sku = 'wp-rtw-1';
    expect(Object.keys((await json<Body>(await send(c, token, { transfer: sku, apply: false }))).errors)).toEqual(['variants.0.sku', 'variants.1.sku']);
    expect((await json(await send(c, token, { transfer: transfer(), apply: true }))).errors).toEqual({ revision: ['The revision field is required when apply is accepted.'] });
  });

  it('turns guests away', async () => {
    await setUpHosted();
    expect((await send(config(), '', { transfer: transfer(), apply: false })).status).toBe(401);
  });

  it('asks for the catalogue to be set up first', async () => {
    const c = config(), { token } = await owner(c);
    expect((await send(c, token, { transfer: transfer(), apply: false })).status).toBe(409);
  });
});

describe('Catalogue storage', () => {
  it('gives back exactly what NY Office saved, including keys the tables have no column for', async () => {
    const saved: Catalogue = {
      inventory: {
        products: [
          { id: 'p1', name: 'Kente Shirt', type: 'Tops & shirts', price: '120.50', offerPrice: 99, colours: {}, wordpressId: 7, extra: { kept: true } },
          { id: 'p2', name: 'Plain', type: 'Other', price: 10 },
        ],
        variants: [
          { id: 'v1', productId: 'p1', colour: 'Blue ', fabric: null, size: 'L', sku: 'KS-B-L', quantity: 3, reorderAt: 1, location: 'Shelf 2' },
          { id: 'v2', productId: 'gone', colour: 'Red', size: 'S', sku: 'GONE-S', quantity: 1, reorderAt: 0 },
          { id: 'v3', productId: 'p1', colour: 'BLUE', fabric: '', size: 'XL', sku: 'KS-B-XL', quantity: 0, reorderAt: 1, stockVerified: false },
          { id: 'v4', productId: 'p2', colour: '', fabric: 'Linen', size: 'M', sku: 'PL-M', quantity: 2, reorderAt: 0 },
        ],
        visuals: { '["gone","red",""]': { gallery: ['/red.jpg'] }, '["p1","blue",""]': { swatch: '#0000ff', group: 'blue' }, 'not json': { photo: '/x.jpg' } },
        movements: [{ id: 'm1', change: 3 }, 'free text'],
      },
      collections: [{ id: 'c1', productIds: ['p1'] }, { title: 'No id' }, { id: 'c1', title: 'Same id' }],
      heroes: { website: { use: 'custom', style: 'photos', media: [] } },
    };
    expect((await writeCatalogue(env as Env, saved, null)).revision).toBe(1);
    const loaded = (await loadCatalogue(env as Env))!;
    expect(loaded.catalogue).toEqual(saved);
    expect(JSON.stringify(Object.keys(loaded.catalogue.inventory.visuals as object))).toBe(JSON.stringify(Object.keys(saved.inventory.visuals as object)));
    // Without inventory.visuals, none comes back; a second create is ignored.
    expect((await writeCatalogue(env as Env, hosted(), null)).revision).toBeNull();
    const { visuals: _, ...noVisuals } = hosted().inventory;
    expect((await writeCatalogue(env as Env, { ...hosted(), inventory: noVisuals }, 1)).revision).toBe(2);
    expect(Object.hasOwn((await loadCatalogue(env as Env))!.catalogue.inventory, 'visuals')).toBe(false);
    // A save at an old revision changes nothing.
    expect((await writeCatalogue(env as Env, saved, 1)).revision).toBeNull();
    expect((await loadCatalogue(env as Env))!.catalogue.inventory.products[0].id).toBe('shop-ember');
  });

  it('writes a 10,000-product catalogue in a few statements and reads it back', async () => {
    const products = Array.from({ length: 10_000 }, (_, i) => ({ id: `p${i}`, name: `Style ${i}`, type: 'Kaftans', price: 100 + i, description: 'x'.repeat(200) }));
    const variants = products.flatMap(p => ['S', 'M'].map(size => ({ id: `${p.id}-${size}`, productId: p.id, colour: 'Black', size, sku: `${p.id}-${size}`, quantity: 1, reorderAt: 0 })));
    const big: Catalogue = { inventory: { products, variants, visuals: {}, movements: [] }, collections: [] };
    expect((await writeCatalogue(env as Env, big, null)).revision).toBe(1);
    const loaded = (await loadCatalogue(env as Env))!;
    expect([loaded.catalogue.inventory.products.length, loaded.catalogue.inventory.variants.length]).toEqual([10_000, 20_000]);
    expect(loaded.catalogue.inventory.variants[19_999]).toEqual(variants[19_999]);
  });
});

describe('Size charts', () => {
  const publication = (revision = 0, collections: Record<string, unknown> = {}) => ({
    version: '1.0', revision,
    charts: [{ id: 'staff-product-ember-1', gender: 'men', category: 'trousers', rows: [] }],
    products: { ember: { gender: 'men', category: 'trousers', chartId: 'staff-product-ember-1' } },
    collections,
  });
  const put = (c: Env, token: string | undefined, body: unknown) => api('/demo/staff/size-charts', { config: c, token, method: 'PUT', json: body });

  it('keeps an empty publication’s maps as objects', async () => {
    const body = await (await api('/size-charts')).text();
    expect(body).toContain('"products":{}');
    expect(body).toContain('"collections":{}');
  });

  it('saves charts that survive, and refuses a stale save', async () => {
    const c = config(), { token } = await owner(c);
    const saved = await put(c, token, { revision: 0, publication: publication() });
    expect([saved.status, (await json<Body>(saved)).revision, (await json<Body>(saved)).products.ember.chartId]).toEqual([200, 1, 'staff-product-ember-1']);
    expect((await put(c, token, { revision: 0, publication: publication() })).status).toBe(409);
    expect(await env.DB.prepare('SELECT revision FROM size_chart_publications WHERE id=1').first()).toEqual({ revision: 1 });
    const read = await json<Body>(await api('/size-charts'));
    expect([read.revision, read.charts[0].id]).toEqual([1, 'staff-product-ember-1']);
    expect((await json(await put(c, token, { revision: 1, publication: publication() }))).revision).toBe(2);
  });

  it('keeps a newer revision for charts carried over from the old file', async () => {
    const c = config(), { token } = await owner(c);
    expect((await json(await put(c, token, { revision: 0, publication: publication(7) }))).revision).toBe(8);
  });

  it('follows the current collection garments for collection defaults', async () => {
    await writeCatalogue(env as Env, { inventory: { products: [], variants: [], movements: [] }, collections: [{ id: 'clover', productIds: ['shop-ember', 'shop-amani'] }] }, null);
    const c = config(), { token } = await owner(c);
    expect((await put(c, token, { revision: 0, publication: publication(0, { 'clover:men': { productIds: ['ember'], profile: { gender: 'men', category: 'trousers' } } }) })).status).toBe(200);
    expect((await json<Body>(await api('/size-charts'))).collections['clover:men'].productIds).toEqual(['ember', 'amani']);
  });

  it('lets only catalogue managers save, and maps must be objects', async () => {
    const c = config();
    expect((await put(c, undefined, { revision: 0, publication: publication() })).status).toBe(401);
    const reception = await staffToken(c, 'receptionist');
    expect((await put(c, reception.token, { revision: 0, publication: publication() })).status).toBe(403);
    const { token } = await owner(c);
    const list = await put(c, token, { revision: 0, publication: { ...publication(), products: [] } });
    expect([list.status, (await json(list)).errors]).toEqual([422, { publication: ['Products and collections must be objects.'] }]);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM size_chart_publications').first()).toEqual({ n: 0 });
    const large = await put(c, token, { revision: 0, publication: { ...publication(), charts: [{ id: 'x', rows: ['y'.repeat(2 * 1024 * 1024)] }] } });
    expect([large.status, (await json(large)).errors]).toEqual([422, { publication: ['The size charts are too large to save.'] }]);
  });
});
