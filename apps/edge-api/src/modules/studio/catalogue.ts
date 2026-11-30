// The shared studio catalogue (StudioSales::catalogue and serializeCatalogue) on D1's split tables.
// Laravel kept one JSON row; D1 rows are capped at 2 MB, so products, colour visuals, variants (stock), collections
// and stock movements are rows, and studio_catalogues.payload keeps only the singleton settings (heroes) plus what is
// needed to give back exactly what NY Office saved. Every write is one D1 batch whose statements all depend on the
// nonce set by its first statement, so a write that lost a race changes nothing.
import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { ApiError, ValidationError } from '../../http/errors';
import { phpTruthy, type InputBag } from '../../http/laravel-input';
import { validateOrThrow, type RuleSet } from '../../http/laravel-validator';

export type Obj = Record<string, unknown>;
export type Catalogue = { inventory: { products: Obj[]; variants: Obj[]; visuals?: unknown; movements: unknown[] }; collections: unknown[]; heroes?: unknown; heroDrafts?: unknown };
export type Loaded = { revision: number; updatedAt: string | null; catalogue: Catalogue };
/** What NY Office saved that has no column: whether inventory.visuals was sent, and entries for unknown products. */
type Stored = { visuals: boolean; orphanVisuals: [number, string, unknown][]; orphanVariants: [number, unknown][] };

export const isObj = (value: unknown): value is Obj => value !== null && typeof value === 'object' && !Array.isArray(value);
const parse = (text: unknown): unknown => typeof text === 'string' ? JSON.parse(text) : text ?? null;
/** PHP trim's default characters. */
export const phpTrim = (value: unknown) => String(value ?? '').replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '');

/** Laravel decodes the stored JSON into PHP arrays, so {} and {"0": …, "1": …} come back as lists. */
export function phpArrays(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(phpArrays);
  if (isObj(value)) {
    const keys = Object.keys(value);
    if (keys.every((key, index) => key === String(index))) return keys.map(key => phpArrays(value[key]));
    return Object.fromEntries(keys.map(key => [key, phpArrays(value[key])]));
  }
  return value;
}

/** A colour's key in inventory.visuals: [productId, colour, fabric], trimmed and lower-cased. */
export const visualKey = (productId: unknown, colour: unknown, fabric: unknown) =>
  JSON.stringify([String(productId), phpTrim(colour).toLowerCase(), phpTrim(fabric).toLowerCase()]);

// ---------------------------------------------------------------- reading

export async function loadCatalogue(env: Env): Promise<Loaded | null> {
  const db = env.DB;
  const [head, products, stock, colours, collections, movements] = await db.batch([
    db.prepare('SELECT revision,payload,updated_at FROM studio_catalogues WHERE id=1'),
    db.prepare('SELECT id,name,price_minor,offer_price_minor,payload,sort_order FROM catalogue_products ORDER BY sort_order,rowid'),
    db.prepare(`SELECT s.id,s.product_id,s.size,s.sku,s.quantity,s.stock_verified,s.reorder_at,s.location,s.sort_order,s.payload,c.colour,c.fabric
      FROM catalogue_stock s JOIN catalogue_colours c ON c.id=s.colour_id ORDER BY s.sort_order,s.rowid`),
    db.prepare('SELECT id,payload,sort_order FROM catalogue_colours WHERE listed=1 ORDER BY sort_order,rowid'),
    db.prepare('SELECT payload FROM catalogue_collections ORDER BY sort_order,rowid'),
    db.prepare('SELECT payload FROM catalogue_movements ORDER BY seq'),
  ]);
  const row = head.results[0] as { revision: number; payload: string; updated_at: string | null } | undefined;
  if (!row) return null;
  const meta = (parse(row.payload) ?? {}) as Obj;
  const stored = (isObj(meta.stored) ? meta.stored : { visuals: true, orphanVisuals: [], orphanVariants: [] }) as Stored;

  const variants: [number, unknown][] = [
    ...(stock.results as Obj[]).map(s => [Number(s.sort_order), variantFrom(s)] as [number, unknown]),
    ...stored.orphanVariants,
  ].sort((a, b) => a[0] - b[0]);
  const visuals: [number, string, unknown][] = [
    ...(colours.results as Obj[]).map(c => [Number(c.sort_order), String(c.id), parse(c.payload)] as [number, string, unknown]),
    ...stored.orphanVisuals,
  ].sort((a, b) => a[0] - b[0]);
  const inventory: Catalogue['inventory'] = {
    products: (products.results as Obj[]).map(productFrom),
    variants: variants.map(([, variant]) => variant as Obj),
    ...(stored.visuals || visuals.length ? { visuals: Object.fromEntries(visuals.map(([, key, visual]) => [key, visual])) } : {}),
    movements: (movements.results as Obj[]).map(m => parse(m.payload)),
  };
  const catalogue: Catalogue = {
    inventory, collections: (collections.results as Obj[]).map(c => parse(c.payload)),
    ...(Object.hasOwn(meta, 'heroes') ? { heroes: meta.heroes } : {}),
    ...(Object.hasOwn(meta, 'heroDrafts') ? { heroDrafts: meta.heroDrafts } : {}),
  };
  return { revision: Number(row.revision), updatedAt: row.updated_at, catalogue };
}

function productFrom(row: Obj): Obj {
  const payload = (parse(row.payload) ?? {}) as Obj;
  if (Object.hasOwn(payload, 'price')) return payload;
  // Rows written before M8 kept the prices only in their columns.
  return { id: row.id, name: row.name, ...payload, price: Number(row.price_minor) / 100,
    ...(row.offer_price_minor === null ? {} : { offerPrice: Number(row.offer_price_minor) / 100 }) };
}
function variantFrom(row: Obj): Obj {
  const quantity = Number(row.quantity);
  const payload = parse(row.payload);
  // The column holds the live count (sales change only the column), in the variant's own key position.
  if (isObj(payload)) return { ...payload, quantity };
  return { id: row.id, productId: row.product_id, colour: row.colour, fabric: row.fabric === '' ? null : row.fabric, size: row.size, sku: row.sku, quantity,
    reorderAt: Number(row.reorder_at), ...(row.stock_verified ? {} : { stockVerified: false }), ...(row.location === null ? {} : { location: row.location }) };
}

/** The catalogue as GET /studio/catalogue returns it. */
export const serializeCatalogue = (loaded: Loaded) =>
  ({ ...(phpArrays(loaded.catalogue) as Obj), revision: loaded.revision, updatedAt: loaded.updatedAt });

// ---------------------------------------------------------------- writing

/** A statement's condition: this batch's first write took the catalogue. */
export const OWNED = 'EXISTS (SELECT 1 FROM studio_catalogues WHERE id=1 AND update_nonce=?)';
// Bound JSON is chunked well under D1's 2 MB value limit, so a catalogue of 10,000 products and 50,000 variants
// is a few dozen statements rather than one per row.
const CHUNK = 500_000;

function bulk(env: Env, table: string, columns: string[], rows: unknown[][], nonce: string): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  const select = columns.map((_, i) => `json_extract(value,'$[${i}]')`).join(',');
  let chunk: string[] = [], size = 0;
  const flush = () => {
    if (!chunk.length) return;
    statements.push(env.DB.prepare(`INSERT INTO ${table} (${columns.join(',')}) SELECT ${select} FROM json_each(?) WHERE ${OWNED}`).bind('[' + chunk.join(',') + ']', nonce));
    chunk = []; size = 0;
  };
  for (const row of rows) {
    const text = JSON.stringify(row);
    if (size + text.length > CHUNK) flush();
    chunk.push(text); size += text.length + 1;
  }
  flush();
  return statements;
}

/**
 * The statements that replace the catalogue rows with `catalogue`, plus the singleton payload to store. They run only
 * in a batch whose first statement set update_nonce to `nonce`.
 */
export function replaceStatements(env: Env, catalogue: Catalogue, nonce: string): { payload: string; statements: D1PreparedStatement[] } {
  const { inventory } = catalogue;
  const products = inventory.products, productIds = new Set(products.map(p => String(p.id)));
  const stored: Stored = { visuals: Object.hasOwn(inventory, 'visuals'), orphanVisuals: [], orphanVariants: [] };

  // Colour rows: one per visuals key (listed), and one for each variant colour without a visual.
  const shown = new Map<string, { colour: string; fabric: string }>();
  for (const variant of inventory.variants) {
    const key = visualKey(variant.productId, variant.colour, variant.fabric);
    if (productIds.has(String(variant.productId)) && !shown.has(key)) shown.set(key, { colour: phpTrim(variant.colour), fabric: phpTrim(variant.fabric) });
  }
  const colours: unknown[][] = [], used = new Set<string>(), keys = new Set<string>();
  const claim = (key: string, productId: string, colour: string, fabric: string) => {
    const tuple = JSON.stringify([productId, colour, fabric]);
    if (keys.has(key) || used.has(tuple)) return false;
    keys.add(key); used.add(tuple); return true;
  };
  const visuals = isObj(inventory.visuals) ? Object.entries(inventory.visuals) : [];
  visuals.forEach(([key, visual], index) => {
    let tuple: unknown = null;
    try { tuple = JSON.parse(key); } catch { /* not a colour key */ }
    const known = shown.get(key);
    const parts = Array.isArray(tuple) && tuple.length === 3 && tuple.every(part => typeof part === 'string') ? tuple as string[] : null;
    const colour = known?.colour ?? parts?.[1], fabric = known?.fabric ?? parts?.[2];
    if (parts && productIds.has(parts[0]) && (isObj(visual) || Array.isArray(visual))) {
      if (claim(key, parts[0], colour!, fabric!)) { colours.push([key, parts[0], colour, fabric, JSON.stringify(visual), 1, index]); return; }
    }
    stored.orphanVisuals.push([index, key, visual]);
  });
  let extra = visuals.length;
  for (const [key, { colour, fabric }] of shown) {
    if (keys.has(key)) continue;
    const productId = (JSON.parse(key) as string[])[0];
    // Two different keys can't share a trimmed colour and fabric, as keys are those values lower-cased.
    if (claim(key, productId, colour, fabric)) colours.push([key, productId, colour, fabric, '{}', 0, extra++]);
  }

  const stock: unknown[][] = [];
  inventory.variants.forEach((variant, index) => {
    if (!productIds.has(String(variant.productId))) { stored.orphanVariants.push([index, variant]); return; }
    stock.push([String(variant.id), String(variant.productId), visualKey(variant.productId, variant.colour, variant.fabric), String(variant.size), String(variant.sku),
      Math.trunc(Number(variant.quantity)), variant.stockVerified === false ? 0 : 1, Math.trunc(Number(variant.reorderAt ?? 0)),
      variant.location === undefined || variant.location === null ? null : String(variant.location), index, JSON.stringify(variant)]);
  });
  const seen = new Set<string>();
  const collections = catalogue.collections.map((collection, index) => {
    const id = isObj(collection) && typeof collection.id === 'string' && !seen.has(collection.id) ? collection.id : `#${index}`;
    seen.add(id);
    return [id, JSON.stringify(collection), index];
  });
  const minor = (value: unknown) => value === null || value === undefined ? null : Math.round(Number(value) * 100);

  const statements = [
    ...['catalogue_stock', 'catalogue_colours', 'catalogue_products', 'catalogue_collections', 'catalogue_movements']
      .map(table => env.DB.prepare(`DELETE FROM ${table} WHERE ${OWNED}`).bind(nonce)),
    ...bulk(env, 'catalogue_products', ['id', 'name', 'price_minor', 'offer_price_minor', 'payload', 'sort_order'],
      products.map((p, i) => [String(p.id), String(p.name), minor(p.price), minor(p.offerPrice), JSON.stringify(p), i]), nonce),
    ...bulk(env, 'catalogue_colours', ['id', 'product_id', 'colour', 'fabric', 'payload', 'listed', 'sort_order'], colours, nonce),
    ...bulk(env, 'catalogue_stock', ['id', 'product_id', 'colour_id', 'size', 'sku', 'quantity', 'stock_verified', 'reorder_at', 'location', 'sort_order', 'payload'], stock, nonce),
    ...bulk(env, 'catalogue_collections', ['id', 'payload', 'sort_order'], collections, nonce),
    ...bulk(env, 'catalogue_movements', ['payload'], inventory.movements.map(m => [JSON.stringify(m)]), nonce),
  ];
  const payload = JSON.stringify({
    ...(Object.hasOwn(catalogue, 'heroes') ? { heroes: catalogue.heroes } : {}),
    ...(Object.hasOwn(catalogue, 'heroDrafts') ? { heroDrafts: catalogue.heroDrafts } : {}),
    stored,
  });
  return { payload, statements };
}

/**
 * Replaces the catalogue if it is still at `revision` (null: creates it, only if there is none), with `extra`
 * statements in the same batch (their results come last). Returns the new revision, or null if another write got there first.
 */
export async function writeCatalogue(env: Env, catalogue: Catalogue, revision: number | null, extra: (nonce: string) => D1PreparedStatement[] = () => []): Promise<{ revision: number | null; extra: D1Result[] }> {
  const nonce = crypto.randomUUID(), now = isoUtc();
  const { payload, statements } = replaceStatements(env, catalogue, nonce);
  const head = revision === null
    ? env.DB.prepare('INSERT INTO studio_catalogues (id,payload,revision,update_nonce,created_at,updated_at) VALUES (1,?,1,?,?,?) ON CONFLICT(id) DO NOTHING').bind(payload, nonce, now, now)
    : env.DB.prepare('UPDATE studio_catalogues SET payload=?,revision=revision+1,update_nonce=?,updated_at=? WHERE id=1 AND revision=?').bind(payload, nonce, now, revision);
  const added = extra(nonce);
  const results = await env.DB.batch([head, ...statements, ...added]);
  return { revision: results[0].meta.changes === 1 ? (revision ?? 0) + 1 : null, extra: results.slice(results.length - added.length) };
}

// ---------------------------------------------------------------- validation (DemoStudioSaleController::validateCatalogue)

function heroRules(key: string): RuleSet {
  return [
    [key, ['sometimes', 'array:website,rtw,services']],
    [`${key}.*`, ['array']],
    [`${key}.*.use`, ['required', 'in:default,custom']],
    [`${key}.*.style`, ['required', 'in:photos,video']],
    [`${key}.*.media`, ['present', 'array', 'list', 'max:8']],
    [`${key}.*.media.*`, ['string', 'max:3000']],
    [`${key}.*.eyebrow`, ['nullable', 'string', 'max:60']],
    [`${key}.*.title`, ['nullable', 'string', 'max:80']],
    [`${key}.*.text`, ['nullable', 'string', 'max:300']],
    [`${key}.*.buttonLabel`, ['nullable', 'string', 'max:40']],
    [`${key}.*.buttonTo`, ['nullable', 'string', 'max:160', 'regex:/^(services|rtw|appointment|featured|collection:[A-Za-z0-9_-]+)$/']],
    [`${key}.*.featuredId`, ['nullable', 'string', 'max:150']],
  ];
}
const CATALOGUE_RULES: RuleSet = [
  ['inventory', ['required', 'array:products,variants,visuals,movements']],
  ['inventory.products', ['present', 'array', 'list', 'max:10000']],
  ['inventory.products.*.id', ['required', 'string', 'max:150', 'distinct']],
  ['inventory.products.*.type', ['required', 'string', 'max:100']],
  ['inventory.products.*.createdAt', ['sometimes', 'string']],
  ['inventory.products.*.catalogueId', ['sometimes', 'string']],
  ['inventory.products.*.wordpressId', ['sometimes', 'integer', 'min:1']],
  ['inventory.products.*.sourceUrl', ['sometimes', 'url:https', 'max:2000']],
  ['inventory.products.*.description', ['sometimes', 'nullable', 'string', 'max:20000']],
  ['inventory.products.*.section', ['sometimes', 'nullable', 'in:men,women,accessories']],
  ['inventory.products.*.isNew', ['sometimes', 'boolean']],
  ['inventory.products.*.newUntil', ['sometimes', 'nullable', 'date_format:Y-m-d']],
  ['inventory.products.*.offerPrice', ['sometimes', 'nullable', 'numeric', 'gt:0', 'max:9999999']],
  ['inventory.products.*.sizing', ['sometimes', 'array', 'max:2']],
  ['inventory.products.*.sizing.*', ['in:shirt,trousers', 'distinct']],
  ['inventory.products.*.photo', ['sometimes', 'nullable', 'string']],
  ['inventory.products.*.gallery', ['sometimes', 'array']],
  ['inventory.products.*.colours', ['sometimes', 'array']],
  ['inventory.products.*.name', ['required', 'string', 'max:150']],
  ['inventory.products.*.price', ['required', 'numeric', 'decimal:0,2', 'min:0', 'max:9999999']],
  ['inventory.variants', ['present', 'array', 'list', 'max:50000']],
  ['inventory.variants.*.id', ['required', 'string', 'max:150', 'distinct']],
  ['inventory.variants.*.productId', ['required', 'string', 'max:150']],
  ['inventory.variants.*.quantity', ['required', 'integer', 'min:0', 'max:1000000']],
  ['inventory.variants.*.stockVerified', ['sometimes', 'boolean']],
  ['inventory.variants.*.colour', ['present', 'nullable', 'string', 'max:100']],
  ['inventory.variants.*.fabric', ['nullable', 'string', 'max:100']],
  ['inventory.variants.*.size', ['required', 'string', 'max:30']],
  ['inventory.variants.*.reorderAt', ['required', 'integer', 'min:0']],
  ['inventory.variants.*.location', ['sometimes', 'nullable', 'string', 'max:150']],
  ['inventory.variants.*.sku', ['required', 'string', 'max:150', 'distinct']],
  ['inventory.visuals', ['sometimes', 'array']],
  ['inventory.visuals.*.swatch', ['sometimes', 'nullable', 'regex:/^#[0-9a-fA-F]{6}$/']],
  ['inventory.visuals.*.group', ['sometimes', 'nullable', 'in:black,blue,light,brown']],
  ['inventory.movements', ['present', 'array', 'list']],
  ['collections', ['present', 'array', 'list']],
  ...heroRules('heroes'),
  ...heroRules('heroDrafts'),
];

/** The validated catalogue: inventory, collections and the heroes, each kept whole as Laravel's validated() does. */
export async function validateCatalogue(input: InputBag): Promise<Catalogue> {
  await validateOrThrow(CATALOGUE_RULES, { data: input });
  const data = Object.fromEntries(['inventory', 'collections', 'heroes', 'heroDrafts'].filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]])) as Obj;
  const inventory = data.inventory as Obj;
  // Lists arrive as JSON arrays or as {"0": …} objects; keep them as arrays.
  const list = (value: unknown) => (Array.isArray(value) ? value : Object.values(value as Obj));
  const catalogue = { ...data, inventory: { ...inventory, products: list(inventory.products), variants: list(inventory.variants), movements: list(inventory.movements) }, collections: list(data.collections) } as Catalogue;
  for (const variant of catalogue.inventory.variants) {
    variant.colour ??= '';
    if (!phpTruthy(variant.colour) && !phpTruthy(variant.fabric)) throw new ValidationError({ 'inventory.variants': ['Each variant needs a colour or fabric.'] });
  }
  return catalogue;
}

export const CATALOGUE_CHANGED = 'The catalogue changed on another device. Reload the shared catalogue before editing again.';
export const notReady = () => new ApiError(409, 'The shared catalogue is not ready. Refresh NY Studio.');
