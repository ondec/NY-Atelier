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
    const mime = Object.entries(HERO_TYPES).find(([, kind]) => kind.extension === match[3].toLowerCase())![0], etag = head.httpEtag ?? '"' + head.etag + '"', headers = new Headers({ 'Content-Type': mime, 'Content-Length': String(head.size), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=31536000, immutable', 'Accept-Ranges': 'bytes', 'ETag': etag, 'Content-Disposition': 'inline' });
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
