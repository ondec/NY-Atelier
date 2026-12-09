import type { Env } from '../../env';
import { ApiError,ValidationError } from '../../http/errors';
import { DAMAGED_IMAGE,IMAGE_TYPES,imageStructureOk,MEDIA_CSP } from '../../../../../packages/shared/hero-media';

// Laravel's private "fittings" disk keeps files under this R2 prefix; database paths are relative to it.
export const MEDIA_ROOT = 'fittings/';
export const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'video/mp4', 'video/quicktime', 'video/webm'];
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic', 'image/heif': 'heif',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
};
export const extension = (mime: string) => EXTENSIONS[mime] ?? 'bin';

const ascii = (bytes: Uint8Array, start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
const starts = (bytes: Uint8Array, ...prefix: number[]) => prefix.every((b, i) => bytes[i] === b);
const HEIC = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'];
const HEIF = ['mif1', 'msf1', 'heif'];
const MP4 = ['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'mmp4'];

/**
 * Reads the file's own bytes, like Laravel's finfo check, for the allowed photo and video types only.
 * The browser-supplied type and file name are never trusted. Unknown content returns null.
 */
export async function sniff(file: Blob): Promise<string | null> {
  const bytes = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  if (starts(bytes, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (['GIF87a', 'GIF89a'].includes(ascii(bytes, 0, 6))) return 'image/gif';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (starts(bytes, 0x1a, 0x45, 0xdf, 0xa3)) return ascii(bytes, 0, bytes.length).includes('webm') ? 'video/webm' : null;
  const atom = ascii(bytes, 4, 8);
  if (atom === 'ftyp') {
    const brand = ascii(bytes, 8, 12);
    if (HEIC.includes(brand)) return 'image/heic';
    if (HEIF.includes(brand)) return 'image/heif';
    if (brand === 'qt  ') return 'video/quicktime';
    if (MP4.includes(brand)) return 'video/mp4';
    return null;
  }
  if (['moov', 'mdat', 'wide', 'free'].includes(atom)) return 'video/quicktime';
  return null;
}

/** Laravel's Str::limit(basename(original), 175, ''): the last path part, cut to 175 characters. */
export function clientName(name: string): string {
  const base = name.split(/[\\/]/).filter(Boolean).pop() ?? '';
  const chars = Array.from(base);
  return chars.length > 175 ? chars.slice(0, 175).join('') : base;
}

type Range = { offset: number; length: number } | 'unsatisfiable' | null;
/** One "bytes=" range, as Symfony's BinaryFileResponse accepts it. Anything else is served whole. */
export function parseRange(header: string | undefined, size: number): Range {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (match[1] === '' && match[2] === '')) return null;
  let start: number, end: number;
  if (match[1] === '') { start = Math.max(0, size - Number(match[2])); end = size - 1; }
  else { start = Number(match[1]); end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1); }
  if (start > end || start >= size) return 'unsatisfiable';
  return { offset: start, length: end - start + 1 };
}

/** Streams a private file through the API with byte ranges, so videos seek in Safari. Staff never get a bucket link. */
export async function respond(env: Env, path: string, mime: string, rangeHeader: string | undefined): Promise<Response> {
  const key = MEDIA_ROOT + path;
  const head = await env.MEDIA.head(key);
  if (!head) throw new ApiError(404, '');
  const headers = new Headers({ 'Content-Type': mime, 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Content-Security-Policy': MEDIA_CSP, 'Accept-Ranges': 'bytes' });
  const range = parseRange(rangeHeader, head.size);
  if (range === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${head.size}`);
    return new Response(null, { status: 416, headers });
  }
  const object = await env.MEDIA.get(key, range ? { range } : {});
  if (!object) throw new ApiError(404, '');
  if (range) {
    headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`);
    headers.set('Content-Length', String(range.length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set('Content-Length', String(head.size));
  return new Response(object.body, { status: 200, headers });
}

/** Every photo must be structurally complete with nothing appended; checked for all files before any is stored. */
export async function assertCompleteImages(files: File[]) {
  for (const file of files) {
    const mime = await sniff(file);
    if (mime && IMAGE_TYPES.includes(mime) && !imageStructureOk(new Uint8Array(await file.arrayBuffer()), mime)) throw new ValidationError({ attachments: [DAMAGED_IMAGE] });
  }
}
