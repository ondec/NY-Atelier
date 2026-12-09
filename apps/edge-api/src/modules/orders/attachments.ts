// OrderAttachmentController: inspiration photos and videos on an order, kept private in R2.
import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { ApiError, ValidationError } from '../../http/errors';
import type { InputBag } from '../../http/laravel-input';
import { validateOrThrow } from '../../http/laravel-validator';
import { clientName, extension, MEDIA_ROOT, MEDIA_TYPES, assertCompleteImages, respond, sniff } from '../records/media';
import { MAX_UPLOAD_BYTES } from '../records/service';
import { findOrder } from './service';
import { canChangeInspiration, canViewInspiration, type Viewer } from './workflow';

export const MAX_FILES = 12;
const list = (env: Env, orderId: number) =>
  env.DB.prepare('SELECT id,name,mime_type,size FROM order_attachments WHERE order_id=? ORDER BY created_at, name').bind(orderId).all().then(r => r.results);
const tooMany = () => new ValidationError({ attachments: [`An order can have up to ${MAX_FILES} photos and videos.`] });

export async function add(env: Env, viewer: Viewer, reference: string, input: InputBag) {
  const { order } = await findOrder(env, reference, false);
  if (!canChangeInspiration(viewer, order)) throw new ApiError(403, 'You can’t add inspiration to this order.');
  await validateOrThrow([
    ['attachments', ['required', 'array', 'list', 'min:1', 'max:6']],
    ['attachments.*', ['required', 'file', 'mimetypes:' + MEDIA_TYPES.join(','), 'max:20480']],
  ], { data: input, sniff });
  const files = Object.values(input.attachments as Record<string, File>);
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_UPLOAD_BYTES) throw new ValidationError({ attachments: ['Keep the photos and videos under 60 MB in total.'] });
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM order_attachments WHERE order_id=?').bind(order.id).first<{ n: number }>();
  if ((count?.n ?? 0) + files.length > MAX_FILES) throw tooMany();

  // Files go to R2 first; the rows then appear together, and only while the order stays within 12 files.
  await assertCompleteImages(files);
  const uploads: { id: string; path: string; name: string; mime: string; size: number }[] = [];
  const now = isoUtc();
  try {
    for (const file of files) {
      const id = crypto.randomUUID(), mime = (await sniff(file))!;
      const path = `orders/${order.id}/${id}.${extension(mime)}`;
      await env.MEDIA.put(MEDIA_ROOT + path, file, { httpMetadata: { contentType: mime } });
      uploads.push({ id, path, name: clientName(file.name), mime, size: file.size });
    }
    const fresh = uploads.map(() => '?').join(',');
    const guard = `(SELECT COUNT(*) FROM order_attachments WHERE order_id=? AND id NOT IN (${fresh})) + ? <= ${MAX_FILES}`;
    const results = await env.DB.batch(uploads.map(file => env.DB.prepare(`INSERT INTO order_attachments (id,order_id,path,name,mime_type,size,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,? WHERE ${guard} AND EXISTS (SELECT 1 FROM orders WHERE id=?)`)
      .bind(file.id, order.id, file.path, file.name, file.mime, file.size, now, now, order.id, ...uploads.map(u => u.id), uploads.length, order.id)));
    if (results.some(r => r.meta.changes !== 1)) {
      await remove(env, uploads);
      throw tooMany();
    }
  } catch (error) {
    if (!(error instanceof ValidationError)) await remove(env, uploads);
    throw error;
  }
  return { attachments: await list(env, order.id) };
}
async function remove(env: Env, uploads: { path: string }[]) {
  if (uploads.length) await env.MEDIA.delete(uploads.map(file => MEDIA_ROOT + file.path)).catch(() => undefined);
}

export async function file(env: Env, viewer: Viewer, reference: string, attachment: string, range: string | undefined) {
  const { order } = await findOrder(env, reference, false);
  if (!canViewInspiration(viewer, order)) throw new ApiError(404, '');
  const row = await env.DB.prepare('SELECT path,mime_type FROM order_attachments WHERE order_id=? AND id=?').bind(order.id, attachment).first<{ path: string; mime_type: string }>();
  if (!row) throw new ApiError(404, '');
  return respond(env, row.path, row.mime_type, range);
}

export async function destroy(env: Env, viewer: Viewer, reference: string, attachment: string) {
  const { order } = await findOrder(env, reference, false);
  if (!canChangeInspiration(viewer, order)) throw new ApiError(403, 'You can’t remove inspiration from this order.');
  const row = await env.DB.prepare('SELECT id,path FROM order_attachments WHERE order_id=? AND id=?').bind(order.id, attachment).first<{ id: string; path: string }>();
  if (!row) throw new ApiError(404, '');
  const [, used] = await env.DB.batch([
    env.DB.prepare('DELETE FROM order_attachments WHERE id=?').bind(row.id),
    // A fitting shared by several orders shares the same stored file, so it is only deleted when unused.
    env.DB.prepare('SELECT EXISTS (SELECT 1 FROM order_attachments WHERE path=?) OR EXISTS (SELECT 1 FROM fitting_attachments WHERE path=?) AS used').bind(row.path, row.path),
  ]);
  if (!(used.results[0] as { used: number }).used) await env.MEDIA.delete(MEDIA_ROOT + row.path);
  return { deleted: true };
}
