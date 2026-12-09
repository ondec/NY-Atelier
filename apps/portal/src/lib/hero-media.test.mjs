import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
let hero, heroModule;
before(async () => {
    const source = await readFile(new URL('../../../../packages/shared/hero-media.ts', import.meta.url), 'utf8');
    const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
    heroModule = 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
    hero = await import(heroModule);
});
// A real 1×1 PNG: uploads must now be structurally complete images.
const bytes = () => Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
const fixed = () => {
    const stream = new TransformStream();
    return { readable: stream.readable, writable: stream.writable };
};
function store() {
    const map = new Map();
    return { map, async put(key, body, options) {
            const data = new Uint8Array(await new Response(body).arrayBuffer());
            map.set(key, { data, options });
            return {};
        }, async delete(key) {
            map.delete(key);
        }, async head(key) {
            const o = map.get(key);
            return o ? { size: o.data.length, httpEtag: '"synthetic"', httpMetadata: o.options.httpMetadata } : null;
        }, async get(key, options) {
            const o = map.get(key);
            if (!o) {
                return null;
            }
            const range = options?.range;
            return { body: new Response(range ? o.data.slice(range.offset, range.offset + range.length) : o.data).body };
        } };
}
test('hero upload streams sniffed media into only the hero prefix without retaining a client filename', async () => {
    const bucket = store(), data = bytes(), request = new Request('https://workspace.example.test/api/studio/media', { method: 'POST', headers: { 'Content-Type': 'image/png', 'Content-Length': String(data.length) }, body: data });
    const path = await hero.uploadHero(request, bucket, fixed);
    assert.match(path, /^\/uploads\/heroes\/[a-f0-9-]{36}\.png$/);
    assert.equal(bucket.map.size, 1);
    assert.deepEqual([...bucket.map.values()][0].data, data);
});
test('hero upload rejects missing length, oversized bodies, unsupported/spoofed types and length mismatch', async () => {
    for (const [type, length, data] of [['image/png', null, bytes()], ['image/png', '20000000', bytes()], ['image/svg+xml', '10', bytes()], ['image/jpeg', String(bytes().length), bytes()], ['image/png', '20', bytes()]]) {
        const bucket = store(), headers = { 'Content-Type': type, ...(length ? { 'Content-Length': length } : {}) }, request = new Request('https://workspace.example.test/upload', { method: 'POST', headers, body: data });
        await assert.rejects(() => hero.uploadHero(request, bucket, fixed));
        assert.equal(bucket.map.size, 0);
    }
});
test('hero serving supports HEAD, validators and single ranges without exposing any other bucket prefix', async () => {
    const bucket = store(), path = await hero.uploadHero(new Request('https://example.test', { method: 'POST', headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes().length) }, body: bytes() }), bucket, fixed);
    let response = await hero.serveHero(new Request('https://site.example.test' + path, { headers: { Range: 'bytes=1-3' } }), bucket);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('Content-Range'), 'bytes 1-3/' + bytes().length);
    assert.equal((await response.arrayBuffer()).byteLength, 3);
    response = await hero.serveHero(new Request('https://site.example.test' + path, { method: 'HEAD' }), bucket);
    assert.equal(response.body, null);
    assert.equal(response.headers.get('Content-Length'), String(bytes().length));
    assert.equal((await hero.serveHero(new Request('https://site.example.test' + path, { headers: { 'If-None-Match': '"synthetic"' } }), bucket)).status, 304);
    for (const suffix of ['/fittings/private.jpg', '/uploads/heroes/not-an-id.png', '/uploads/heroes/../private', '/uploads/heroes/' + crypto.randomUUID() + '.html']) {
        assert.equal((await hero.serveHero(new Request('https://site.example.test' + suffix), bucket)).status, 404);
    }
});
test('hero streaming refuses short and overlong bodies and deletes a losing partial object', async () => {
    for (const length of [bytes().length - 1, bytes().length + 1]) {
        const bucket = store();
        await assert.rejects(() => hero.uploadHero(new Request('https://example.test', { method: 'POST', headers: { 'Content-Type': 'image/png', 'Content-Length': String(length) }, body: bytes() }), bucket, fixed));
        assert.equal(bucket.map.size, 0);
    }
});
test('an R2 failure before reading the body cancels the stream and leaves no public object', async () => {
    const bucket = store();
    bucket.put = async () => {
        throw new Error('Storage unavailable');
    };
    const request = new Request('https://example.test', { method: 'POST', headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes().length) }, body: bytes() });
    await assert.rejects(() => hero.uploadHero(request, bucket, fixed));
    assert.equal(bucket.map.size, 0);
});
test('hosted hero URLs fail closed without a public origin and local defaults require the explicit local setting', () => {
    const request = new Request('http://127.0.0.1:3000/upload');
    for (const vars of [{}, { NY_WEBSITE_ORIGIN: 'http://localhost:3000' }, { NY_WEBSITE_ORIGIN: 'https://localhost' }, { NY_WEBSITE_ORIGIN: 'https://site.example.test/path' }, { NY_WEBSITE_ORIGIN: 'https://' + crypto.randomUUID() + ':' + crypto.randomUUID() + '@site.example.test' }]) {
        assert.throws(() => hero.heroMediaOrigin(vars, request));
    }
    assert.equal(hero.heroMediaOrigin({ NY_WEBSITE_ORIGIN: 'https://site.example.test' }, request), 'https://site.example.test');
    assert.equal(hero.heroMediaOrigin({ NY_HERO_MEDIA_LOCAL: '1' }, request), 'http://127.0.0.1:3000');
});
test('the Cloudflare upload handler checks same-origin and the staff permission before touching R2 or the body', async () => {
    const load = async file => ts.transpileModule(await readFile(new URL(file, import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
    const asModule = js => 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
    const modules = {
        '../../../../packages/shared/api-client': asModule(await load('../../../../packages/shared/api-client.ts')),
        '../../../../packages/shared/hero-media': heroModule,
        './request-security': asModule(await load('./request-security.ts')),
        './staff-cookie': asModule(await load('./staff-cookie.ts')),
        './staff-permissions': asModule(await load('./staff-permissions.ts')),
    };
    const js = (await load('./hero-upload.ts')).replace(/from '([^']+)'/g, (_, name) => "from '" + modules[name] + "'");
    const { heroUpload, isHeroUpload } = await import(asModule(js));
    const bucket = store(), oldFixed = globalThis.FixedLengthStream, calls = [];
    globalThis.FixedLengthStream = class {
        constructor() {
            Object.assign(this, fixed());
        }
    };
    let permissions = [];
    const API = { fetch: async upstream => {
        calls.push(upstream);
        return Response.json({ staff: { id: 1, role: 'catalogue', permissions } });
    } };
    const env = { API, MEDIA: bucket, NY_WEBSITE_ORIGIN: 'https://site.example.test' };
    const cookie = '__Secure-ny_staff=' + Buffer.from('1|' + 'a'.repeat(48)).toString('base64url');
    const request = (extra = {}) => new Request('https://workspace.example.test/api/studio/media', { method: 'POST', headers: { Host: 'workspace.example.test', Origin: 'https://workspace.example.test', Cookie: cookie, 'CF-Connecting-IP': '203.0.113.9', 'Content-Type': 'image/png', 'Content-Length': String(bytes().length), ...extra }, body: bytes() });
    try {
        assert.equal(isHeroUpload(request()), true);
        assert.equal(isHeroUpload(new Request('https://workspace.example.test/api/studio/media')), false);
        assert.equal((await heroUpload(request({ Origin: 'https://evil.example.test' }), env)).status, 403);
        assert.equal((await heroUpload(request({ Cookie: '' }), env)).status, 403);
        assert.equal(calls.length, 0);
        assert.equal((await heroUpload(request(), env)).status, 403);
        assert.equal(bucket.map.size, 0);
        permissions = ['catalogue.manage'];
        assert.equal((await heroUpload(request({ 'CF-Connecting-IP': '' }), env)).status, 403);
        assert.equal((await heroUpload(request(), { ...env, MEDIA: undefined })).status, 503);
        assert.equal((await heroUpload(request(), { ...env, NY_WEBSITE_ORIGIN: undefined })).status, 503);
        assert.equal(bucket.map.size, 0);
        const response = await heroUpload(request(), env);
        assert.equal(response.status, 200);
        assert.match((await response.json()).path, /^https:\/\/site.example.test\/uploads\/heroes\//);
        assert.equal(bucket.map.size, 1);
        assert.equal(calls.at(-1).headers.get('X-NY-Client-IP'), '203.0.113.9');
        assert.equal(calls.at(-1).headers.get('Authorization'), 'Bearer 1|' + 'a'.repeat(48));
        // Catalogue photos: their own folder; any other folder is refused before R2 is touched.
        const catalogue = (folder, extra = {}) => new Request('https://workspace.example.test/api/studio/media?folder=' + folder, { method: 'POST', headers: { Host: 'workspace.example.test', Origin: 'https://workspace.example.test', Cookie: cookie, 'CF-Connecting-IP': '203.0.113.9', 'Content-Type': 'image/png', 'Content-Length': String(bytes().length), ...extra }, body: bytes() });
        assert.equal(isHeroUpload(catalogue('catalogue')), true);
        const photo = await heroUpload(catalogue('catalogue'), env);
        assert.equal(photo.status, 200);
        assert.match((await photo.json()).path, /^https:\/\/site.example.test\/uploads\/catalogue\/[a-f0-9-]{36}\.png$/);
        assert.equal([...bucket.map.keys()].filter(key => key.startsWith('catalogue/')).length, 1);
        for (const folder of ['fittings', 'backups', '..%2Ffittings', '']) {
            const refused = await heroUpload(catalogue(folder), env);
            assert.equal(refused.status, 422, folder);
        }
        assert.equal(bucket.map.size, 2);
        permissions = [];
        assert.equal((await heroUpload(catalogue('catalogue'), env)).status, 403);
        assert.equal(bucket.map.size, 2);
    }
    finally {
        if (oldFixed === undefined) {
            delete globalThis.FixedLengthStream;
        }
        else {
            globalThis.FixedLengthStream = oldFixed;
        }
    }
});
test('a conditional R2 collision never deletes an existing object', async () => {
    const bucket = store();
    let deletions = 0;
    bucket.put = async () => null;
    bucket.delete = async () => {
        deletions++;
    };
    await assert.rejects(() => hero.uploadHero(new Request('https://example.test', { method: 'POST', headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes().length) }, body: bytes() }), bucket, fixed));
    assert.equal(deletions, 0);
});
test('catalogue photos go to their own folder, are photos only, and are served from that folder alone', async () => {
    const bucket = store(), data = bytes();
    const upload = (type, body, folder) => hero.uploadHero(new Request('https://example.test', { method: 'POST', headers: { 'Content-Type': type, 'Content-Length': String(body.length) }, body }), bucket, fixed, folder);
    const path = await upload('image/png', data, 'catalogue');
    assert.match(path, /^\/uploads\/catalogue\/[a-f0-9-]{36}\.png$/);
    assert.deepEqual([...bucket.map.keys()], ['catalogue/' + path.split('/').pop()]);
    const video = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);
    await assert.rejects(() => upload('video/mp4', video, 'catalogue'), /JPG, PNG or WebP photo/);
    assert.equal(bucket.map.size, 1);
    let response = await hero.serveHero(new Request('https://site.example.test' + path), bucket);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Type'), 'image/png');
    assert.equal(response.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), data);
    // The same file name under the hero folder, another folder, or as a catalogue video is not found.
    const name = path.split('/').pop();
    for (const other of ['/uploads/heroes/' + name, '/uploads/fittings/' + name, '/uploads/catalogue/' + name.replace('.png', '.mp4'), '/uploads/catalogue/../fittings/' + name]) {
        assert.equal((await hero.serveHero(new Request('https://site.example.test' + other), bucket)).status, 404, other);
    }
    assert.equal(hero.mediaFolder(null), 'heroes');
    assert.equal(hero.mediaFolder('catalogue'), 'catalogue');
    assert.equal(hero.mediaFolder('fittings'), null);
});

test('photos must be complete images with nothing appended, and served media is sandboxed', async () => {
    const upload = (data, type = 'image/png') => hero.uploadHero(new Request('https://example.test', { method: 'POST', headers: { 'Content-Type': type, 'Content-Length': String(data.length) }, body: data, duplex: 'half' }), store(), () => new TransformStream());
    const page = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    for (const data of [Uint8Array.from([...bytes(), ...page]), bytes().subarray(0, 40), Uint8Array.from([...bytes().subarray(0, 8), ...page])]) {
        await assert.rejects(() => upload(data), (error) => error.status === 422 && /damaged or has extra data/.test(error.message));
    }
    assert.equal(hero.imageStructureOk(bytes(), 'image/png'), true);
    const bucket = store(), path = await hero.uploadHero(new Request('https://example.test', { method: 'POST', headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes().length) }, body: bytes(), duplex: 'half' }), bucket, () => new TransformStream());
    const response = await hero.serveHero(new Request('https://example.test' + path), bucket);
    assert.match(response.headers.get('Content-Security-Policy'), /default-src 'none'.*sandbox/);
});
