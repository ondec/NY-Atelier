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
const bytes = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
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
test('the actual portal upload handler checks staff permission and same-origin before touching R2', async () => {
    const bucket = store(), gate = { authorized: false, sameOrigin: true }, oldFixed = globalThis.FixedLengthStream;
    globalThis.__nyM13HeroRoute = { canManageCatalogue: async () => gate.authorized, studioSameOrigin: () => gate.sameOrigin, onCloudflare: () => true, cloudflareHeroStorage: async () => ({ MEDIA: bucket }), heroOrigin: () => 'https://site.example.test' };
    globalThis.FixedLengthStream = class {
        constructor() {
            const stream = fixed();
            this.readable = stream.readable;
            this.writable = stream.writable;
        }
    };
    try {
        let source = await readFile(new URL('../app/api/studio/media/route.ts', import.meta.url), 'utf8');
        source = source.replace(/^import \{([^}]+)\} from '@\/lib\/(?:studio-access|api-fetch|hero-storage)';/gm, (_, names) => 'const {' + names + '}=globalThis.__nyM13HeroRoute;').replace(/from '\.\.\/[^']+hero-media';/, "from '" + heroModule + "';");
        const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText, { POST } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
        const request = () => new Request('https://workspace.example.test/api/studio/media', { method: 'POST', headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes().length) }, body: bytes() });
        assert.equal((await POST(request())).status, 403);
        assert.equal(bucket.map.size, 0);
        gate.authorized = true;
        gate.sameOrigin = false;
        assert.equal((await POST(request())).status, 403);
        assert.equal(bucket.map.size, 0);
        gate.sameOrigin = true;
        const response = await POST(request());
        assert.equal(response.status, 200);
        assert.match((await response.json()).path, /^https:\/\/site.example.test\/uploads\/heroes\//);
        assert.equal(bucket.map.size, 1);
    }
    finally {
        delete globalThis.__nyM13HeroRoute;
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
