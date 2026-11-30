// CatalogueTransfer and CatalogueTransferController: adds imported WordPress products from another catalogue
// (this Mac → the hosted catalogue). Only adds: existing products, sizes and photos are never changed, and every added
// size arrives as Not counted with no stock. The catalogue as it was is kept in R2 so the import can be undone while
// nothing else has been saved.
import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { ApiError, ValidationError } from '../../http/errors';
import { phpBoolean, phpIntval, type InputBag } from '../../http/laravel-input';
import { validateOrThrow, type RuleSet } from '../../http/laravel-validator';
import type { Viewer } from '../orders/workflow';
import { isObj, loadCatalogue, OWNED, phpArrays, phpTrim, writeCatalogue, type Catalogue, type Obj } from './catalogue';

export const FORMAT = 'ny-atelier-catalogue-transfer';
export const SITE = 'https://rtw.thenyatelier.com';
const REASON = 'wordpress-import';
const CHANGED = 'The catalogue changed while you were reviewing. Preview the import again.';

/** WordPressCatalogueImport::images: comma-separated https links to rtw.thenyatelier.com uploads only. */
export function images(value: string): string[] {
  const list = value.split(',').map(url => url.trim()).filter(url => url !== '');
  for (const url of list) {
    let parts: URL | null = null;
    try { parts = new URL(url); } catch { /* refused below */ }
    if (!parts || parts.protocol !== 'https:' || parts.hostname !== 'rtw.thenyatelier.com' || parts.username || parts.password || parts.port
      || !parts.pathname.startsWith('/wp-content/uploads/') || !/\.(png|jpe?g|webp|gif)$/i.test(parts.pathname)) {
      throw new Error('Unsupported WordPress image URL.');
    }
  }
  return [...new Set(list)];
}

const RULES: RuleSet = [
  ['format', ['required', 'in:' + FORMAT]], ['version', ['required', 'integer', 'in:1']], ['source', ['required', 'in:' + SITE]],
  ['products', ['present', 'array', 'list', 'max:2000']],
  ['products.*.id', ['required', 'string', 'max:150', 'distinct']],
  ['products.*.name', ['required', 'string', 'max:150']],
  ['products.*.type', ['required', 'string', 'max:100']],
  ['products.*.price', ['required', 'numeric', 'decimal:0,2', 'min:0', 'max:9999999']],
  ['products.*.wordpressId', ['required', 'integer', 'min:1', 'distinct']],
  ['products.*.sourceUrl', ['sometimes', 'nullable', 'url:https', 'max:2000', 'starts_with:' + SITE + '/']],
  ['products.*.description', ['sometimes', 'nullable', 'string', 'max:20000']],
  ['products.*.photo', ['sometimes', 'nullable', 'string', 'max:2000']],
  ['products.*.gallery', ['sometimes', 'array', 'list', 'max:50']],
  ['products.*.gallery.*', ['string', 'max:2000']],
  ['variants', ['present', 'array', 'list', 'max:20000']],
  ['variants.*.id', ['required', 'string', 'max:150', 'distinct']],
  ['variants.*.productId', ['required', 'string', 'max:150']],
  ['variants.*.colour', ['present', 'nullable', 'string', 'max:100']],
  ['variants.*.fabric', ['sometimes', 'nullable', 'string', 'max:100']],
  ['variants.*.size', ['required', 'string', 'max:30']],
  ['variants.*.sku', ['required', 'string', 'max:150', 'distinct:ignore_case']],
  ['variants.*.reorderAt', ['sometimes', 'integer', 'min:0', 'max:1000000']],
  ['visuals', ['present', 'array', 'list', 'max:20000']],
  ['visuals.*.productId', ['required', 'string', 'max:150']],
  ['visuals.*.colour', ['present', 'nullable', 'string', 'max:100']],
  ['visuals.*.fabric', ['present', 'nullable', 'string', 'max:100']],
  ['visuals.*.gallery', ['required', 'array', 'list', 'min:1', 'max:50']],
  ['visuals.*.gallery.*', ['string', 'max:2000']],
];
const list = (value: unknown) => (Array.isArray(value) ? value : isObj(value) ? Object.values(value) : []) as Obj[];
const lower = (value: unknown) => phpTrim(value).toLowerCase();
const sizeKey = (productId: string, variant: Obj) => JSON.stringify([productId, lower(variant.colour), lower(variant.fabric), lower(variant.size)]);
const iso8601 = (value: string) => value.replace(/\.\d{3}Z$/, '+00:00');

type Summary = { added_products: number; added_sizes: number; added_photo_sets: number; kept_products: string[]; skipped_sizes: number };
export async function merge(catalogue: Catalogue, input: unknown): Promise<{ catalogue: Catalogue; summary: Summary }> {
  const transfer = (isObj(input) ? input : {}) as Obj;
  await validateOrThrow(RULES, { data: transfer });
  const incoming = { products: list(transfer.products), variants: list(transfer.variants), visuals: list(transfer.visuals) };
  try {
    for (const product of incoming.products) images([product.photo ?? null, ...list(product.gallery)].filter(Boolean).join(','));
    for (const visual of incoming.visuals) images(list(visual.gallery).join(','));
  } catch {
    throw new ValidationError({ transfer: ['Photos must be links to rtw.thenyatelier.com uploads.'] });
  }
  for (const variant of incoming.variants) {
    if (!(variant.colour ?? '') && !variant.fabric) throw new ValidationError({ transfer: ['Each size needs a colour or fabric.'] });
  }

  const products = new Map(catalogue.inventory.products.map(product => [String(product.id), product]));
  const variants = [...catalogue.inventory.variants];
  const visuals: Obj = isObj(catalogue.inventory.visuals) ? { ...catalogue.inventory.visuals } : { ...list(catalogue.inventory.visuals) };
  const byWordPress = new Map([...products.values()].filter(product => product.wordpressId !== undefined && product.wordpressId !== null).map(product => [String(product.wordpressId), String(product.id)]));
  const summary: Summary = { added_products: 0, added_sizes: 0, added_photo_sets: 0, kept_products: [], skipped_sizes: 0 };

  const target = new Map<string, string>();
  for (const product of incoming.products) {
    const id = String(product.id);
    const existingId = products.has(id) ? id : byWordPress.get(String(product.wordpressId)) ?? null;
    if (existingId) {
      // Staff may have renamed, repriced or re-photographed it here; leave the product itself alone.
      const existing = products.get(existingId)!;
      target.set(id, String(existing.id));
      summary.kept_products.push(String(existing.name));
      continue;
    }
    products.set(id, { ...product, createdAt: iso8601(isoUtc()) });
    target.set(id, id);
    summary.added_products++;
  }

  const ids = new Set(variants.map(variant => String(variant.id)));
  const skus = new Set(variants.map(variant => lower(variant.sku)));
  const sizes = new Set(variants.map(variant => sizeKey(String(variant.productId), variant)));
  for (const variant of incoming.variants) {
    const productId = target.get(String(variant.productId)) ?? null;
    const sku = lower(variant.sku), size = productId ? sizeKey(productId, variant) : null;
    if (!productId || ids.has(String(variant.id)) || skus.has(sku) || sizes.has(size!)) { summary.skipped_sizes++; continue; }
    variants.push({ id: variant.id, productId, colour: variant.colour ?? '', fabric: variant.fabric ?? null, size: variant.size, sku: variant.sku,
      quantity: 0, stockVerified: false, reorderAt: variant.reorderAt ?? 2 });
    ids.add(String(variant.id)); skus.add(sku); sizes.add(size!);
    summary.added_sizes++;
  }

  for (const visual of incoming.visuals) {
    const productId = target.get(String(visual.productId));
    if (!productId) continue;
    // Same key shape as the WordPress import and the Studio editor: [productId, colour, fabric], lower-cased.
    const key = JSON.stringify([productId, lower(visual.colour), lower(visual.fabric)]);
    if (!Object.hasOwn(visuals, key)) { visuals[key] = { gallery: visual.gallery }; summary.added_photo_sets++; }
  }
  return { catalogue: { ...catalogue, inventory: { ...catalogue.inventory, products: [...products.values()], variants, visuals } }, summary };
}

/** POST /studio/catalogue/transfer: preview (apply false) or apply an import. */
export async function store(env: Env, viewer: Viewer, input: InputBag) {
  await validateOrThrow([['transfer', ['required', 'array']], ['apply', ['required', 'boolean']], ['revision', ['required_if_accepted:apply', 'integer', 'min:1']]], { data: input });
  const apply = phpBoolean(input.apply);
  const loaded = await loadCatalogue(env);
  if (!loaded) throw new ApiError(409, 'Open NY Office inventory once so the shared catalogue is set up, then import.');
  // The catalogue as Laravel decodes it, so lists and maps compare the same way.
  const before = phpArrays(loaded.catalogue) as Catalogue;
  const merged = await merge(before, input.transfer);
  if (!apply) return { summary: merged.summary, revision: loaded.revision };
  if (loaded.revision !== phpIntval(input.revision)) throw new ApiError(409, CHANGED);
  const { summary } = merged;
  if (!summary.added_products && !summary.added_sizes && !summary.added_photo_sets) throw new ApiError(422, 'Nothing new to add. These products are already in the catalogue.');

  // Full snapshots are too large for a D1 row: the backup row points at a copy in R2.
  const key = `catalogue-backups/${crypto.randomUUID()}.json`, now = isoUtc();
  await env.MEDIA.put(key, JSON.stringify(before), { httpMetadata: { contentType: 'application/json' } });
  const saved = await writeCatalogue(env, merged.catalogue, loaded.revision, nonce => [
    env.DB.prepare(`INSERT INTO studio_catalogue_backups (reason,revision_before,revision_after,payload_key,summary,created_by,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,? WHERE ${OWNED} RETURNING id`).bind(REASON, loaded.revision, loaded.revision + 1, key, JSON.stringify(summary), viewer.id, now, now, nonce),
  ]);
  if (saved.revision === null) {
    await env.MEDIA.delete(key);
    throw new ApiError(409, CHANGED);
  }
  return { summary, revision: saved.revision, backup: (saved.extra[0].results[0] as { id: number }).id };
}

/** POST /studio/catalogue/transfer/{backup}/undo: puts the catalogue back, only if nothing has been saved since. */
export async function undo(env: Env, backup: number) {
  const [loaded, saved] = await Promise.all([
    loadCatalogue(env),
    env.DB.prepare('SELECT revision_after,payload_key,restored_at FROM studio_catalogue_backups WHERE id=? AND reason=?').bind(backup, REASON)
      .first<{ revision_after: number; payload_key: string; restored_at: string | null }>(),
  ]);
  if (!loaded || !saved) throw new ApiError(404, 'This import cannot be found.');
  if (saved.restored_at) throw new ApiError(409, 'This import has already been undone.');
  const moved = () => new ApiError(409, 'The catalogue has changed since this import, so it can no longer be undone automatically.');
  if (loaded.revision !== Number(saved.revision_after)) throw moved();
  const object = await env.MEDIA.get(saved.payload_key);
  if (!object) throw new ApiError(404, 'This import cannot be found.');
  const now = isoUtc();
  const restored = await writeCatalogue(env, await object.json<Catalogue>(), loaded.revision, nonce => [
    env.DB.prepare(`UPDATE studio_catalogue_backups SET restored_at=?,updated_at=? WHERE id=? AND restored_at IS NULL AND ${OWNED}`).bind(now, now, backup, nonce),
  ]);
  if (restored.revision === null) throw moved();
  return { revision: restored.revision };
}
