import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { type Env } from '../src/index.ts';
import { route } from '../src/routes.ts';

const files: Record<string, string> = {
  '/index.html': '<!doctype html><title>Website</title>',
  '/shop/index.html': '<!doctype html><title>Shop</title>',
  '/assets/app-1a2b.js': 'console.log(1)',
  '/shop/assets/shop-3c4d.js': 'console.log(2)',
  '/images/hero.jpg': 'jpeg',
};

type Call = { url: string; method: string; headers: Headers; body: string };

function environment(api: (call: Call) => Response = () => Response.json({ ok: true }), vars: Partial<Env> = {}) {
  const calls: Call[] = [];
  const env = {
    ASSETS: { fetch: async (input: Request) => { const path = new URL(input.url).pathname; return path in files ? new Response(files[path], { headers: { 'Content-Type': 'text/plain' } }) : new Response('missing', { status: 404 }); } },
    API: { fetch: async (input: Request) => { const call = { url: input.url, method: input.method, headers: input.headers, body: await input.text() }; calls.push(call); return api(call); } },
    ...vars,
  } as unknown as Env;
  return { env, calls };
}

const visitor = { 'CF-Connecting-IP': '203.0.113.9' };
const send = (env: Env, path: string, init: RequestInit = {}, origin = 'https://site.example.com') =>
  worker.fetch(new Request(`${origin}${path}`, { ...init, headers: { ...visitor, ...(init.headers as Record<string, string> | undefined) } }), env);

test('pages of each app get that app’s index.html, uncached', async () => {
  const { env } = environment(() => Response.json({ currency: 'GHS', products: [{ id: 'aegis', name: 'Aegis', description: null, type: null, section: null, priceMinor: 100, offerPriceMinor: null, photos: [] }] }));
  for (const [path, title] of [['/', 'Website'], ['/our-story', 'Website'], ['/shop', 'Shop'], ['/shop/product/aegis', 'Shop']]) {
    const response = await send(env, path);
    assert.equal(response.status, 200, path);
    assert.match(await response.text(), new RegExp(`<title>${title}</title>`), path);
    assert.equal(response.headers.get('Cache-Control'), 'no-cache', path);
  }
});

test('build files are cached by kind and missing files are 404, not a page', async () => {
  const { env } = environment();
  assert.equal((await send(env, '/assets/app-1a2b.js')).headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
  assert.equal((await send(env, '/shop/assets/shop-3c4d.js')).headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
  assert.equal((await send(env, '/images/hero.jpg')).headers.get('Cache-Control'), 'public, max-age=86400, stale-while-revalidate=604800');
  assert.equal((await send(env, '/assets/missing.js')).status, 404);
});

test('hidden files, unknown API paths and writes to pages are refused', async () => {
  const { env, calls } = environment();
  assert.equal((await send(env, '/.env')).status, 404);
  assert.equal((await send(env, '/shop/../.git/config')).status, 404);
  assert.equal((await send(env, '/api/demo/staff/orders')).status, 404);
  assert.equal((await send(env, '/api/shop/catalogue', { method: 'POST' })).status, 405);
  assert.equal((await send(env, '/contact', { method: 'POST' })).status, 405);
  assert.deepEqual(route('/api/consultations/not-a-uuid/reply', 'POST'), { kind: 'block', status: 404 });
  assert.equal(calls.length, 0);
});

test('every response carries the security headers, and noindex while hidden', async () => {
  const { env } = environment(undefined, { NY_PUBLIC_SITES_NOINDEX: '1' });
  const response = await send(env, '/');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(response.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal(response.headers.get('X-Robots-Tag'), 'noindex');
  const listed = environment(undefined, { NY_PUBLIC_SITES_NOINDEX: '0', NY_WEBSITE_ORIGIN: 'https://site.example.com' }).env;
  assert.equal((await send(listed, '/')).headers.get('X-Robots-Tag'), null);
});

test('the catalogue goes to the API binding with the visitor’s IP in the trusted header only', async () => {
  const { env, calls } = environment(() => Response.json({ products: [] }));
  const response = await send(env, '/api/shop/catalogue', { headers: { 'X-NY-Client-IP': '198.51.100.1', 'X-Forwarded-For': '198.51.100.2' } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { products: [] });
  assert.equal(calls[0].url, 'https://api.internal/api/shop/catalogue');
  assert.equal(calls[0].headers.get('X-NY-Client-IP'), '203.0.113.9');
  assert.equal(calls[0].headers.get('X-Forwarded-For'), null);
});

test('without the platform visitor IP the API is never called', async () => {
  const { env, calls } = environment();
  const response = await worker.fetch(new Request('https://site.example.com/api/shop/catalogue'), env);
  assert.equal(response.status, 503);
  assert.equal(calls.length, 0);
});

test('size charts are public with CORS; consultations need small JSON bodies', async () => {
  const { env, calls } = environment(call => Response.json({ received: JSON.parse(call.body || 'null') }, { status: call.url.endsWith('/consultations') ? 201 : 200 }));
  assert.equal((await send(env, '/api/size-charts')).headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal((await send(env, '/api/consultations', { method: 'POST', body: '{}' })).status, 415);
  assert.equal((await send(env, '/api/consultations', { method: 'POST', body: JSON.stringify({ note: 'x'.repeat(17 * 1024) }), headers: { 'Content-Type': 'application/json' } })).status, 413);
  const created = await send(env, '/api/consultations', { method: 'POST', body: '{"name":"Ama"}', headers: { 'Content-Type': 'application/json' } });
  assert.equal(created.status, 201);
  assert.deepEqual(await created.json(), { received: { name: 'Ama' } });
  const id = '0b6f7e7c-6d9c-4bd8-9bd0-2f8a1a6b2c11';
  assert.equal((await send(env, `/api/consultations/${id}/reply`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } })).status, 200);
  assert.equal(calls.at(-1)!.url, `https://api.internal/api/consultations/${id}/reply`);
});

test('a start-time password binding stays in an httpOnly cookie and only returns for the same challenge', async () => {
  const id = '0b6f7e7c-6d9c-4bd8-9bd0-2f8a1a6b2c11', binding = 'a'.repeat(64);
  const { env, calls } = environment(call => call.url.endsWith('/auth/start')
    ? Response.json({ challengeId: id, passwordBinding: binding }, { status: 201 })
    : Response.json({ token: '12|t', customer: { name: 'Ama' } }));
  const json = { 'Content-Type': 'application/json' };
  const started = await send(env, '/api/account/start', { method: 'POST', body: '{"email":"ama@example.com","password":"secret-pass-1"}', headers: json });
  assert.deepEqual(await started.json(), { challengeId: id });
  const cookie = started.headers.get('Set-Cookie')!;
  assert.match(cookie, new RegExp(`^__Host-ny_signin_bind=${id}\\.${binding}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=900$`));
  const value = cookie.split(';')[0];
  await send(env, '/api/account/verify', { method: 'POST', body: JSON.stringify({ challengeId: id, code: '123456', passwordBinding: 'b'.repeat(64) }), headers: { ...json, Cookie: value } });
  assert.equal(JSON.parse(calls.at(-1)!.body).passwordBinding, binding);
  // A page-supplied binding is dropped, and another challenge gets none.
  await send(env, '/api/account/verify', { method: 'POST', body: JSON.stringify({ challengeId: '1b6f7e7c-6d9c-4bd8-9bd0-2f8a1a6b2c11', code: '123456', passwordBinding: binding }), headers: { ...json, Cookie: value } });
  assert.equal('passwordBinding' in JSON.parse(calls.at(-1)!.body), false);
});

test('customer sign-in keeps the token in an httpOnly cookie and sends it as a bearer token', async () => {
  const { env, calls } = environment(call => {
    if (call.url.endsWith('/auth/verify')) return Response.json({ token: '12|secret-token', expiresAt: '2027-01-01T00:00:00Z', customer: { name: 'Ama' } });
    if (call.url.endsWith('/auth/me')) return call.headers.get('Authorization') === 'Bearer 12|secret-token' ? Response.json({ customer: { name: 'Ama' } }) : Response.json({ message: 'Unauthenticated.' }, { status: 401 });
    return Response.json({ sent: true });
  });
  const json = { 'Content-Type': 'application/json' };
  await send(env, '/api/account/start', { method: 'POST', body: '{"email":"ama@example.com","channel":"sms"}', headers: json });
  assert.deepEqual(JSON.parse(calls[0].body), { channel: 'email', destination: 'ama@example.com' });

  const verified = await send(env, '/api/account/verify', { method: 'POST', body: '{"code":"123456"}', headers: json });
  assert.deepEqual(await verified.json(), { customer: { name: 'Ama' } });
  const cookie = verified.headers.get('Set-Cookie')!;
  assert.match(cookie, /^__Host-ny_customer=[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Secure; Expires=Fri, 01 Jan 2027 00:00:00 GMT$/);
  assert.doesNotMatch(cookie, /secret-token/);

  assert.equal((await send(env, '/api/account/me')).status, 401);
  const value = cookie.split(';')[0];
  const me = await send(env, '/api/account/me', { headers: { Cookie: value } });
  assert.deepEqual(await me.json(), { customer: { name: 'Ama' } });

  const expired = await send(env, '/api/account/me', { headers: { Cookie: '__Host-ny_customer=b2xk' } });
  assert.equal(expired.status, 401);
  assert.match(expired.headers.get('Set-Cookie')!, /Max-Age=0/);
  assert.equal((await send(env, '/api/account/password', { method: 'POST', body: '{}', headers: json })).status, 404);
});

test('robots.txt and sitemap.xml follow the listing setting', async () => {
  const hidden = environment().env;
  assert.equal(await (await send(hidden, '/robots.txt')).text(), 'User-agent: *\nDisallow: /\n');
  assert.equal((await send(hidden, '/sitemap.xml')).status, 404);

  const { env } = environment(() => Response.json({ products: [{ id: 'aegis' }], collections: [{ id: 'red clover' }] }), { NY_PUBLIC_SITES_NOINDEX: '0', NY_WEBSITE_ORIGIN: 'https://site.example.com/' });
  assert.match(await (await send(env, '/robots.txt')).text(), /Sitemap: https:\/\/site\.example\.com\/sitemap\.xml/);
  const xml = await (await send(env, '/sitemap.xml')).text();
  assert.match(xml, /<loc>https:\/\/site\.example\.com\/shop\/product\/aegis<\/loc>/);
  assert.match(xml, /<loc>https:\/\/site\.example\.com\/shop\/collections\/red%20clover<\/loc>/);
});

test('public hero media is read from only the hero prefix, with ranges and without API authentication',async()=>{
 const name=crypto.randomUUID()+'.mp4',data=new Uint8Array([1,2,3,4]),keys:string[]=[];
 const {env,calls}=environment(undefined,{MEDIA:{head:async key=>{keys.push(key);return {size:data.length,httpEtag:'"synthetic"'};},get:async(_key,options)=>({body:new Response(options?.range?data.slice(options.range.offset,options.range.offset+options.range.length):data).body!}),put:async()=>{throw new Error('Read-only test');},delete:async()=>{throw new Error('Read-only test');}}});
 let response=await send(env,'/uploads/heroes/'+name,{headers:{Range:'bytes=1-2'}});assert.equal(response.status,206);assert.deepEqual(new Uint8Array(await response.arrayBuffer()),data.slice(1,3));assert.deepEqual(keys,['heroes/'+name]);assert.equal(calls.length,0);
 response=await send(env,'/uploads/heroes/private/../../fittings/data.png');assert.equal(response.status,404);assert.equal(keys.length,1);
 response=await send(env,'/uploads/heroes/'+name,{method:'POST'});assert.equal(response.status,405);
});

test('public catalogue photos are read from only the catalogue prefix, photos only',async()=>{
 const name=crypto.randomUUID()+'.jpg',data=new Uint8Array([9,8,7]),keys:string[]=[];
 const {env,calls}=environment(undefined,{MEDIA:{head:async key=>{keys.push(key);return {size:data.length,httpEtag:'"synthetic"'};},get:async()=>({body:new Response(data).body!}),put:async()=>{throw new Error('Read-only test');},delete:async()=>{throw new Error('Read-only test');}}});
 let response=await send(env,'/uploads/catalogue/'+name);assert.equal(response.status,200);assert.equal(response.headers.get('Content-Type'),'image/jpeg');assert.deepEqual(new Uint8Array(await response.arrayBuffer()),data);assert.deepEqual(keys,['catalogue/'+name]);assert.equal(calls.length,0);
 response=await send(env,'/uploads/catalogue/'+crypto.randomUUID()+'.mp4');assert.equal(response.status,404);
 response=await send(env,'/uploads/fittings/'+name);assert.notEqual(response.status,200);
 assert.equal(keys.length,1);
});

test('customer API calls pass through unchanged with the bearer token and visitor IP, without cookies', async () => {
  const { env, calls } = environment(call => new Response(JSON.stringify({ path: new URL(call.url).pathname + new URL(call.url).search }), { status: 201, headers: { 'Content-Type': 'application/json', 'Set-Cookie': 'x=1' } }));
  const response = await send(env, '/api/customer/consultations?page=2', { method: 'POST', body: '{"note":"hem"}', headers: { Authorization: 'Bearer 5|token', 'Content-Type': 'application/json', Cookie: '__Host-ny_customer=abc', 'X-NY-Client-IP': '198.51.100.1' } });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { path: '/api/customer/consultations?page=2' });
  assert.equal(response.headers.get('Set-Cookie'), null);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body, '{"note":"hem"}');
  assert.equal(calls[0].headers.get('Authorization'), 'Bearer 5|token');
  assert.equal(calls[0].headers.get('Cookie'), null);
  assert.equal(calls[0].headers.get('X-NY-Client-IP'), '203.0.113.9');
  assert.equal((await send(env, '/api/customer/auth/me', { method: 'OPTIONS' })).status, 405);
  assert.equal((await send(env, '/api/customer/auth/me', { method: 'POST', body: 'x'.repeat(65 * 1024) })).status, 413);
  assert.equal(calls.length, 1);
});
