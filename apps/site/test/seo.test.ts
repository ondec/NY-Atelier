import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { type Env } from '../src/index.ts';
import { applyMeta, needsCatalogue, pageMeta, type Catalogue } from '../src/seo.ts';

const shell = (title: string) => `<!doctype html><html><head>\n<meta name="description" content="Default." />\n<title>${title}</title>\n</head><body><div id="root"></div></body></html>`;
const files: Record<string, string> = { '/index.html': shell('Website'), '/shop/index.html': shell('Shop') };
const catalogue: Catalogue = {
  currency: 'GHS',
  products: [
    { id: 'shop-ember', name: 'The Ember Pocket', description: null, type: 'Tops & shirts', section: null, priceMinor: 120000, offerPriceMinor: null,
      photos: [{ src: 'https://workspace.example.com/catalogue/ember.jpg' }], colours: [{ name: 'Indigo', sizes: [{ availability: 'low' }] }, { name: 'Sand', sizes: [{ availability: 'sold_out' }] }] },
    { id: 'gone', name: 'Gone </script><b>', description: 'Sold out "everywhere".', type: null, section: null, priceMinor: 5050, offerPriceMinor: 4000, photos: [],
      colours: [{ name: 'Red', sizes: [{ availability: 'sold_out' }] }] },
  ],
  collections: [{ id: 'red-clover-set', title: 'Red Clover Set', copy: 'Stripes and a red pocket.', cover: { src: 'https://workspace.example.com/c.jpg' }, productIds: ['shop-ember'] }],
};

function environment(vars: Partial<Env> = {}, api: () => Response = () => Response.json(catalogue)) {
  let apiCalls = 0;
  const env = {
    ASSETS: { fetch: async (input: Request) => { const path = new URL(input.url).pathname; return path in files ? new Response(files[path]) : new Response('missing', { status: 404 }); } },
    API: { fetch: async () => { apiCalls++; return api(); } },
    NY_WEBSITE_ORIGIN: 'https://site.example.com', NY_PUBLIC_SITES_NOINDEX: '0', ...vars,
  } as unknown as Env;
  return { env, calls: () => apiCalls };
}
const get = async (env: Env, path: string) => {
  const response = await worker.fetch(new Request(`https://site.example.com${path}`, { headers: { 'CF-Connecting-IP': '203.0.113.9' } }), env);
  return { response, html: await response.text() };
};
const jsonLd = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(match => JSON.parse(match[1]));

test('each website page gets its own title, description, canonical address and preview', async () => {
  const { env, calls } = environment();
  const { html } = await get(env, '/services');
  assert.match(html, /<title>Services — NY Atelier<\/title>/);
  assert.match(html, /<meta name="description" content="Bespoke tailoring/);
  assert.doesNotMatch(html, /Default\./);
  assert.match(html, /<link rel="canonical" href="https:\/\/site\.example\.com\/services" \/>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/site\.example\.com\/images\/home\/for-her\.webp" \/>/);
  assert.doesNotMatch(html, /name="robots"/);
  assert.equal(calls(), 0, 'ordinary pages never read the catalogue');
  const home = await get(env, '/');
  assert.deepEqual(jsonLd(home.html).map(item => item['@type']), ['Organization', 'WebSite']);
});

test('a product page describes the product for search engines and link previews', async () => {
  const { env } = environment();
  const { response, html } = await get(env, '/shop/product/shop-ember');
  assert.equal(response.status, 200);
  assert.match(html, /<title>The Ember Pocket — NY Atelier<\/title>/);
  assert.match(html, /content="The Ember Pocket, tops &amp; shirts from NY Atelier ready-to-wear, made in Accra\. GHS 1,200\. Available in Indigo, Sand\."/);
  assert.match(html, /<meta property="og:type" content="product" \/>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/workspace\.example\.com\/catalogue\/ember\.jpg" \/>/);
  const [product] = jsonLd(html);
  assert.equal(product['@type'], 'Product');
  assert.deepEqual(product.offers, { '@type': 'Offer', url: 'https://site.example.com/shop/product/shop-ember', priceCurrency: 'GHS', price: '1200.00',
    availability: 'https://schema.org/InStock', itemCondition: 'https://schema.org/NewCondition', seller: { '@type': 'Organization', name: 'NY Atelier' } });
});

test('offer prices, sold-out pieces and unsafe text', () => {
  const meta = pageMeta('/shop/product/gone', 'https://site.example.com', catalogue);
  const offers = meta.data[0].offers as Record<string, string>;
  assert.equal(offers.price, '40.00');
  assert.equal(offers.availability, 'https://schema.org/OutOfStock');
  const html = applyMeta(shell('Shop'), meta, 'https://site.example.com', true);
  assert.equal(html.match(/<\/script>/g)?.length, 1, 'only the structured data script closes');
  assert.match(html, /<title>Gone &lt;\/script&gt;&lt;b&gt; — NY Atelier<\/title>/);
  assert.match(html, /content="Sold out &quot;everywhere&quot;\."/);
});

test('dollar patterns in paths and catalogue text stay literal', () => {
  const meta = pageMeta('/shop/product/gone', 'https://site.example.com', catalogue);
  const html = applyMeta(shell('Shop'), { ...meta, title: "Price $& $` $' $$", description: "Desc $'", path: "/shop/$'x" }, 'https://site.example.com', true);
  assert.match(html, /<title>Price \$&amp; \$` \$' \$\$<\/title>/);
  assert.ok(html.includes('content="Desc $\'"'));
  assert.ok(html.includes(`<link rel="canonical" href="https://site.example.com/shop/$'x" />`));
  assert.equal(html.match(/<\/head>/g)?.length, 1);
});

test('collections list their pieces', async () => {
  const { env } = environment();
  const { html } = await get(env, '/shop/collections/red-clover-set');
  const [page] = jsonLd(html);
  assert.equal(page['@type'], 'CollectionPage');
  assert.equal(page.mainEntity.itemListElement[0].url, 'https://site.example.com/shop/product/shop-ember');
  assert.match(html, /<title>Red Clover Set — NY Atelier<\/title>/);
});

test('unknown products are 404 and private pages stay out of search results', async () => {
  const { env } = environment();
  const missing = await get(env, '/shop/product/nope');
  assert.equal(missing.response.status, 404);
  assert.match(missing.html, /<div id="root">/, 'the app still loads and shows its own not-found page');
  assert.match(missing.html, /<meta name="robots" content="noindex" \/>/);
  for (const path of ['/account', '/appointment/reply', '/shop/saved', '/no-such-page']) {
    assert.match((await get(env, path)).html, /<meta name="robots" content="noindex" \/>/, path);
  }
  for (const path of ['/shop', '/shop/men', '/shop/all', '/contact']) {
    assert.doesNotMatch((await get(env, path)).html, /name="robots"/, path);
  }
});

test('when the catalogue is unavailable a product page still loads with the shop details', async () => {
  const { env } = environment({}, () => new Response('down', { status: 503 }));
  const { response, html } = await get(env, '/shop/product/shop-ember');
  assert.equal(response.status, 200);
  assert.match(html, /<title>Shop — NY Atelier<\/title>/);
  assert.doesNotMatch(html, /name="robots"/);
});

test('staging keeps every page out of search results and uses its own address', async () => {
  const { env } = environment({ NY_PUBLIC_SITES_NOINDEX: '1', NY_WEBSITE_ORIGIN: undefined });
  const { html } = await get(env, '/services');
  assert.match(html, /<meta name="robots" content="noindex" \/>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/site\.example\.com\/services" \/>/);
});

test('only product and collection pages need the catalogue', () => {
  assert.equal(needsCatalogue('/shop/product/x'), true);
  assert.equal(needsCatalogue('/shop/collections/x'), true);
  assert.equal(needsCatalogue('/shop/collections'), false);
  assert.equal(needsCatalogue('/shop/all'), false);
});
