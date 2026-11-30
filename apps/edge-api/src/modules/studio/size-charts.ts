// SizeChartController::update: NY Office replaces the published size charts when the revision it read still matches.
// The portal validates each chart in detail; this stores the publication and guards its revision.
import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { ApiError, ValidationError } from '../../http/errors';
import { phpIntval, type InputBag } from '../../http/laravel-input';
import { validateOrThrow } from '../../http/laravel-validator';
import { isObj } from './catalogue';

const MAX_BYTES = 2 * 1024 * 1024;
const CHANGED = 'Charts have changed in another window. Reload the charts before saving.';

/** `raw` is the request body as sent: the publication is decoded from it so empty maps stay {}. */
export async function update(env: Env, raw: string, input: InputBag) {
  await validateOrThrow([
    ['revision', ['required', 'integer', 'min:0']],
    ['publication', ['required', 'array']],
    ['publication.version', ['required', 'in:1.0']],
    ['publication.revision', ['required', 'integer', 'min:0']],
    ['publication.charts', ['present', 'array', 'list', 'max:2000']],
    ['publication.products', ['present', 'array', 'max:20000']],
    ['publication.collections', ['present', 'array', 'max:2000']],
  ], { data: input });
  let publication: unknown = null;
  try { publication = (JSON.parse(raw) as { publication?: unknown })?.publication ?? null; } catch { /* refused below */ }
  if (!isObj(publication) || !isObj(publication.products) || !isObj(publication.collections)) {
    throw new ValidationError({ publication: ['Products and collections must be objects.'] });
  }
  if (new TextEncoder().encode(raw).length > MAX_BYTES) throw new ValidationError({ publication: ['The size charts are too large to save.'] });

  const row = await env.DB.prepare('SELECT revision FROM size_chart_publications WHERE id=1').first<{ revision: number }>();
  const stored = Number(row?.revision ?? 0);
  if (phpIntval(input.revision) !== stored) throw new ApiError(409, CHANGED);
  // Never go backwards, so charts carried over from the old file keep a newer revision.
  publication.revision = Math.max(stored, phpIntval(publication.revision)) + 1;
  const now = isoUtc(), payload = JSON.stringify(publication);
  const written = row
    ? await env.DB.prepare('UPDATE size_chart_publications SET payload=?,revision=?,updated_at=? WHERE id=1 AND revision=?').bind(payload, publication.revision, now, stored).run()
    : await env.DB.prepare('INSERT INTO size_chart_publications (id,payload,revision,created_at,updated_at) VALUES (1,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(payload, publication.revision, now, now).run();
  // Another window saved first.
  if (written.meta.changes !== 1) throw new ApiError(409, CHANGED);
  return publication;
}
