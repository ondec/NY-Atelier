/** Public media only: website heroes and catalogue photos. This module never accepts a caller-supplied R2 key. */
export const HERO_TYPES: Record<string, {
    extension: string;
    limit: number;
}> = {
    'image/jpeg': { extension: 'jpg', limit: 15 * 1024 * 1024 }, 'image/png': { extension: 'png', limit: 15 * 1024 * 1024 }, 'image/webp': { extension: 'webp', limit: 15 * 1024 * 1024 },
    'video/mp4': { extension: 'mp4', limit: 100 * 1024 * 1024 }, 'video/webm': { extension: 'webm', limit: 100 * 1024 * 1024 },
};
export interface HeroBucket {
    put(key: string, body: ReadableStream<Uint8Array>, options: {
        httpMetadata: {
            contentType: string;
        };
        onlyIf?: {
            etagDoesNotMatch: string;
        };
    }): Promise<unknown>;
    delete(key: string): Promise<unknown>;
    head(key: string): Promise<{
        size: number;
        httpEtag?: string;
        etag?: string;
        httpMetadata?: {
            contentType?: string;
        };
    } | null>;
    get(key: string, options?: {
        range: {
            offset: number;
            length: number;
        };
    }): Promise<{
        body: ReadableStream<Uint8Array>;
    } | null>;
}
/** R2 folders for public media. Catalogue photos (products, colours, collections) are photos only, never video. */
export type MediaFolder = 'heroes' | 'catalogue';
/** The folder an upload asks for (?folder=…); hero uploads name none. Anything else is refused. */
export function mediaFolder(value: string | null): MediaFolder | null {
    return value === null || value === 'heroes' ? 'heroes' : value === 'catalogue' ? 'catalogue' : null;
}
export class HeroMediaError extends Error {
    status: number;
    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}
const reject = (status: number, message: string): never => {
    throw new HeroMediaError(status, message);
};
/** Served media is never treated as a page: no scripts, no requests, no forms, even if a file were disguised. */
export const MEDIA_CSP = "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox";
const PUBLIC = /^\/uploads\/(heroes|catalogue)\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(jpg|png|webp|mp4|webm))$/i;
const ascii = (b: Uint8Array, a: number, z: number) => String.fromCharCode(...b.subarray(a, z));
export function heroMime(bytes: Uint8Array): string | null {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return 'image/jpeg';
    }
    if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) {
        return 'image/png';
    }
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
        return 'image/webp';
    }
    if (ascii(bytes, 4, 8) === 'ftyp' && ['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'mmp4'].includes(ascii(bytes, 8, 12))) {
        return 'video/mp4';
    }
    if ([0x1a, 0x45, 0xdf, 0xa3].every((b, i) => bytes[i] === b) && ascii(bytes, 0, 64).includes('webm')) {
        return 'video/webm';
    }
    return null;
}
type Fixed = {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
};
function fixedLength(length: number): Fixed {
    const ctor = (globalThis as unknown as {
        FixedLengthStream?: new (length: number) => Fixed;
    }).FixedLengthStream;
    if (!ctor) {
        throw new HeroMediaError(503, 'Media storage is unavailable. Try again.');
    }
    return new ctor(length);
}
/** Raw File request bodies stream through a known-length buffer, so 100-MiB videos are never buffered as formData. */
export async function uploadHero(request: Request, bucket: HeroBucket, makeFixed: (n: number) => Fixed = fixedLength, folder: MediaFolder = 'heroes'): Promise<string> {
    const mime = (request.headers.get('content-type') ?? '').split(';')[0].toLowerCase(), kind = HERO_TYPES[mime];
    if (!kind || folder === 'catalogue' && mime.startsWith('video/')) {
        reject(422, folder === 'catalogue' ? 'Choose a JPG, PNG or WebP photo.' : 'Choose a JPG, PNG or WebP photo, or an MP4 or WebM video.');
    }
    const header = request.headers.get('content-length');
    if (!header || !/^\d+$/.test(header)) {
        reject(411, 'Choose a file with a known upload size.');
    }
    const length = Number(header);
    if (!Number.isSafeInteger(length) || length < 1 || length > kind.limit) {
        reject(422, mime.startsWith('video/') ? 'Videos can be up to 100 MB.' : 'Photos can be up to 15 MB.');
    }
    if (!request.body) {
        reject(422, 'Choose a file to upload.');
    }
    const reader = request.body!.getReader(), initial: Uint8Array[] = [];
    let seen = 0, prefix = new Uint8Array();
    try {
        while (prefix.length < 64 && seen < length) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            initial.push(value);
            seen += value.length;
            if (seen > length) {
                reject(422, 'The uploaded file size changed.');
            }
            const head = new Uint8Array(Math.min(64, seen));
            let pos = 0;
            for (const part of initial) {
                const take = Math.min(head.length - pos, part.length);
                head.set(part.subarray(0, take), pos);
                pos += take;
                if (pos === head.length) {
                    break;
                }
            }
            prefix = head;
        }
        if (heroMime(prefix) !== mime) {
            reject(422, 'The file contents do not match the selected photo or video type.');
        }
        if (mime.startsWith('image/')) {
            // Photos (15 MB at most) are read whole and must be structurally complete with nothing appended.
            while (seen < length) {
                const { done, value } = await reader.read();
                if (done) {
                    break;
                }
                initial.push(value);
                seen += value.length;
                if (seen > length) {
                    reject(422, 'The uploaded file size changed.');
                }
            }
            if (seen !== length) {
                reject(422, 'The uploaded file size changed.');
            }
            const whole = new Uint8Array(length);
            let at = 0;
            for (const part of initial) {
                whole.set(part, at);
                at += part.length;
            }
            if (!imageStructureOk(whole, mime)) {
                reject(422, DAMAGED_IMAGE);
            }
        }
        const name = crypto.randomUUID() + '.' + kind.extension, key = folder + '/' + name, stream = makeFixed(length), writer = stream.writable.getWriter();
        let created = false;
        const upload = bucket.put(key, stream.readable, { httpMetadata: { contentType: mime }, onlyIf: { etagDoesNotMatch: '*' } }).then(object => {
            if (!object) {
                throw new HeroMediaError(503, 'Media storage is unavailable. Try again.');
            }
            created = true;
            return object;
        });
        const pump = (async () => {
            try {
                for (const part of initial) {
                    await writer.write(part);
                }
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) {
                        break;
                    }
                    seen += value.length;
                    if (seen > length) {
                        reject(422, 'The uploaded file size changed.');
                    }
                    await writer.write(value);
                }
                if (seen !== length) {
                    reject(422, 'The uploaded file size changed.');
                }
                await writer.close();
            }
            catch (e) {
                await writer.abort(e).catch(() => {
                });
                throw e;
            }
        })();
        try {
            const [object] = await Promise.all([upload, pump]);
            if (!object) {
                throw new HeroMediaError(503, 'Media storage is unavailable. Try again.');
            }
            return '/uploads/' + folder + '/' + name;
        }
        catch (e) {
            await reader.cancel().catch(() => {
            });
            await stream.readable.cancel(e).catch(() => {
            });
            await writer.abort(e).catch(() => {
            });
            await Promise.allSettled([upload, pump]);
            if (created) {
                await bucket.delete(key).catch(() => {
                });
            }
            throw e;
        }
    }
    catch (e) {
        await reader.cancel().catch(() => {
        });
        throw e;
    }
}
/** Deliberately narrow public read surface; no fitting/order/backup prefix or arbitrary object key can be read. */
export async function serveHero(request: Request, bucket: Pick<HeroBucket, 'head' | 'get'>): Promise<Response> {
    const match = new URL(request.url).pathname.match(PUBLIC);
    if (!match) {
        return new Response(null, { status: 404 });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    const folder = match[1].toLowerCase();
    if (folder === 'catalogue' && /^(mp4|webm)$/i.test(match[3])) {
        return new Response(null, { status: 404 });
    }
    const key = folder + '/' + match[2], head = await bucket.head(key);
    if (!head) {
        return new Response(null, { status: 404 });
    }
    const mime = Object.entries(HERO_TYPES).find(([, kind]) => kind.extension === match[3].toLowerCase())![0], etag = head.httpEtag ?? '"' + head.etag + '"', headers = new Headers({ 'Content-Type': mime, 'Content-Length': String(head.size), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=31536000, immutable', 'Accept-Ranges': 'bytes', 'ETag': etag, 'Content-Disposition': 'inline', 'Content-Security-Policy': MEDIA_CSP });
    if (request.headers.get('if-none-match')?.split(',').map(s => s.trim()).some(s => s === etag || s === '*')) {
        headers.delete('Content-Length');
        return new Response(null, { status: 304, headers });
    }
    if (request.method === 'HEAD') {
        return new Response(null, { headers });
    }
    let range: {
        offset: number;
        length: number;
    } | undefined;
    const raw = request.headers.get('range'), r = raw?.match(/^bytes=(\d*)-(\d*)$/);
    if (r && (r[1] || r[2]) && (!request.headers.has('if-range') || request.headers.get('if-range') === etag)) {
        const start = r[1] ? Number(r[1]) : Math.max(0, head.size - Number(r[2])), end = r[1] ? r[2] ? Math.min(Number(r[2]), head.size - 1) : head.size - 1 : head.size - 1;
        if (start > end || start >= head.size) {
            headers.set('Content-Range', 'bytes */' + head.size);
            headers.delete('Content-Length');
            return new Response(null, { status: 416, headers });
        }
        range = { offset: start, length: end - start + 1 };
        headers.set('Content-Range', `bytes ${start}-${end}/${head.size}`);
        headers.set('Content-Length', String(range.length));
    }
    const object = await bucket.get(key, range ? { range } : undefined);
    if (!object) {
        return new Response(null, { status: 404 });
    }
    return new Response(object.body, { status: range ? 206 : 200, headers });
}
/** Uploaded URLs must work on the public site; hosted environments never fall back to localhost/workspace. */
export function heroMediaOrigin(env: {
    NY_WEBSITE_ORIGIN?: string;
    NY_HERO_MEDIA_LOCAL?: string;
}, request: Request) {
    const value = env.NY_WEBSITE_ORIGIN ?? (env.NY_HERO_MEDIA_LOCAL === '1' ? new URL(request.url).origin : '');
    let url: URL;
    try {
        url = new URL(value);
    }
    catch {
        throw new HeroMediaError(503, 'The website address is not configured.');
    }
    const local = env.NY_HERO_MEDIA_LOCAL === '1' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.origin !== value || url.username || url.password || url.search || url.hash || url.protocol !== 'https:' && !(local && url.protocol === 'http:') || !local && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
        throw new HeroMediaError(503, 'The website address is not configured.');
    }
    return url.origin;
}

// Whole-file structure check for uploaded images. A file passes only if its format's own structure
// (segments, chunks or boxes) runs cleanly from the first byte to the last, with nothing appended,
// so a valid image header can't smuggle a script, archive or page after it ("polyglot" files).
// It walks lengths and markers only: cheap enough for a Worker, no decoding. Videos are not checked here.

export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | 'image/heic' | 'image/heif';
export const IMAGE_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'];

const u16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u32le = (b: Uint8Array, i: number) => b[i] + (b[i + 1] << 8) + (b[i + 2] << 16) + ((b[i + 3] << 24) >>> 0);
const text = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
const fourcc = (b: Uint8Array, i: number) => i + 4 <= b.length && /^[\x20-\x7e]{4}$/.test(text(b, i, 4));

function jpeg(b: Uint8Array) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return false;
  let i = 2, frame = false;
  while (i < b.length) {
    if (b[i] !== 0xff) return false;
    while (i < b.length && b[i] === 0xff) i++; // fill bytes
    if (i >= b.length) return false;
    const marker = b[i++];
    if (marker === 0xd9) return frame && i === b.length; // EOI must be the last byte
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x00) return false; // not valid outside scan data
    if (i + 2 > b.length) return false;
    const length = u16(b, i);
    if (length < 2 || i + length > b.length) return false;
    if ((marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)) frame = true;
    i += length;
    if (marker === 0xda) {
      if (!frame) return false;
      // Entropy-coded data runs until a marker that isn't a stuffed 0x00, a restart marker or fill.
      while (i < b.length) {
        if (b[i] === 0xff && i + 1 < b.length) {
          const next = b[i + 1];
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { i += 2; continue; }
          if (next === 0xff) { i++; continue; }
          break;
        }
        i++;
      }
    }
  }
  return false;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
function png(b: Uint8Array) {
  if (b.length < 8 || PNG_SIGNATURE.some((v, i) => b[i] !== v)) return false;
  let i = 8, first = true;
  while (i + 12 <= b.length) {
    const length = u32(b, i), type = text(b, i + 4, 4);
    if (!/^[A-Za-z]{4}$/.test(type) || length > 0x7fffffff || i + 12 + length > b.length) return false;
    if (first && (type !== 'IHDR' || length !== 13)) return false;
    first = false;
    i += 12 + length;
    if (type === 'IEND') return length === 0 && i === b.length;
  }
  return false;
}

function webp(b: Uint8Array) {
  if (b.length < 20 || text(b, 0, 4) !== 'RIFF' || text(b, 8, 4) !== 'WEBP' || u32le(b, 4) !== b.length - 8) return false;
  let i = 12, first = true;
  while (i + 8 <= b.length) {
    if (!fourcc(b, i)) return false;
    const type = text(b, i, 4), size = u32le(b, i + 4), end = i + 8 + size + (size & 1);
    if (first && !['VP8 ', 'VP8L', 'VP8X'].includes(type)) return false;
    first = false;
    if (end > b.length) return false;
    i = end;
  }
  return !first && i === b.length;
}

function gif(b: Uint8Array) {
  if (b.length < 14 || !['GIF87a', 'GIF89a'].includes(text(b, 0, 6))) return false;
  let i = 13;
  if (b[10] & 0x80) i += 3 * (1 << ((b[10] & 7) + 1)); // global colour table
  const subBlocks = () => { while (i < b.length) { const size = b[i++]; if (size === 0) return true; i += size; } return false; };
  let images = 0;
  while (i < b.length) {
    const block = b[i++];
    if (block === 0x3b) return images > 0 && i === b.length; // trailer must be the last byte
    if (block === 0x21) { if (i >= b.length) return false; i++; if (!subBlocks()) return false; continue; }
    if (block !== 0x2c || i + 9 > b.length) return false;
    const packed = b[i + 8]; i += 9;
    if (packed & 0x80) i += 3 * (1 << ((packed & 7) + 1)); // local colour table
    if (i >= b.length) return false;
    i++; // LZW minimum code size
    if (!subBlocks()) return false;
    images++;
  }
  return false;
}

/** HEIC/HEIF (ISO base media file): top-level boxes must tile the file exactly, starting with ftyp and holding meta. */
function heif(b: Uint8Array) {
  let i = 0, first = true, meta = false;
  while (i < b.length) {
    if (i + 8 > b.length || !fourcc(b, i + 4)) return false;
    let size = u32(b, i), header = 8;
    const type = text(b, i + 4, 4);
    if (size === 1) {
      if (i + 16 > b.length || u32(b, i + 8) !== 0) return false; // over 4 GB is never a photo
      size = u32(b, i + 12); header = 16;
    } else if (size === 0) size = b.length - i;
    if (size < header || i + size > b.length) return false;
    if (first && type !== 'ftyp') return false;
    first = false;
    if (type === 'meta') meta = true;
    i += size;
  }
  return !first && meta;
}

const CHECKS: Record<ImageType, (b: Uint8Array) => boolean> = { 'image/jpeg': jpeg, 'image/png': png, 'image/webp': webp, 'image/gif': gif, 'image/heic': heif, 'image/heif': heif };

/** True when the bytes are a structurally complete image of the given (already sniffed) type. */
export function imageStructureOk(bytes: Uint8Array, type: string): boolean {
  const check = CHECKS[type as ImageType];
  try { return Boolean(check && check(bytes)); } catch { return false; }
}

export const DAMAGED_IMAGE = 'This photo looks damaged or has extra data attached. Save it again as a JPG and try again.';
