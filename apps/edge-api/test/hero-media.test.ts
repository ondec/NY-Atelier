import { env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { serveHero, uploadHero } from '../../../packages/shared/hero-media';
it('streams a hero to native R2 and serves public byte ranges without exposing fitting keys', async () => {
    // A complete PNG padded to about 1 KB with a private ancillary chunk of random bytes.
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), c => c.charCodeAt(0)), filler = crypto.getRandomValues(new Uint8Array(950));
    const chunk = new Uint8Array(12 + filler.length);
    new DataView(chunk.buffer).setUint32(0, filler.length);
    chunk.set([0x72, 0x61, 0x4e, 0x64], 4);
    chunk.set(filler, 8);
    const bytes = new Uint8Array(png.length + chunk.length);
    bytes.set(png.subarray(0, 33));
    bytes.set(chunk, 33);
    bytes.set(png.subarray(33), 33 + chunk.length);
    const request = new Request('https://workspace.example.test/api/studio/media', { method: 'POST', headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes.length) }, body: bytes });
    const path = await uploadHero(request, env.MEDIA), key = path.slice('/uploads/'.length);
    try {
        const response = await serveHero(new Request('https://site.example.test' + path, { headers: { Range: 'bytes=8-31' } }), env.MEDIA);
        expect(response.status).toBe(206);
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes.slice(8, 32));
        expect((await serveHero(new Request('https://site.example.test/fittings/private.png'), env.MEDIA)).status).toBe(404);
        const head = await serveHero(new Request('https://site.example.test' + path, { method: 'HEAD' }), env.MEDIA);
        expect(head.headers.get('Content-Length')).toBe(String(bytes.length));
        expect(head.body).toBeNull();
    }
    finally {
        await env.MEDIA.delete(key);
    }
});
it('native hero streaming rejects a short body and does not leave a public R2 object', async () => {
    const before = await env.MEDIA.list({ prefix: 'heroes/' }), bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await expect(uploadHero(new Request('https://workspace.example.test/upload', { method: 'POST', headers: { 'Content-Type': 'image/png', 'Content-Length': '12' }, body: bytes }), env.MEDIA)).rejects.toBeDefined();
    expect((await env.MEDIA.list({ prefix: 'heroes/' })).objects.map(o => o.key)).toEqual(before.objects.map(o => o.key));
});
