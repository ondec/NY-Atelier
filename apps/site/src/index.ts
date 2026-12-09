// ny-site: the public website at / and the ready-to-wear shop at /shop, as static assets, plus the few public API
// calls they make, sent to the API Worker through the API service binding (entrypoint InternalApi).
// On Render the portal did this job (src/proxy.render.ts and its /api/public routes); see docs/CLOUDFLARE_REBUILD_PLAN.md §9.
import { serveHero, type HeroBucket } from '../../../packages/shared/hero-media.ts';
import { forwardClientRequest } from '../../../packages/shared/api-client.ts';
import { accountRoute, bindingCookie, customerCookie, encodeToken, fromBase64Url, packBinding, readCookie, startBody, unpackBinding } from './account.ts';
import { cacheControl, route, type Site } from './routes.ts';
import { applyMeta, needsCatalogue, pageMeta, type Catalogue } from './seo.ts';

export interface Env {
  ASSETS: Fetcher;
  API: Fetcher;
  MEDIA?: HeroBucket;
  /** The website's own address, for example https://site.thenyatelier.com. Needed for the sitemap. */
  NY_WEBSITE_ORIGIN?: string;
  /** "1" keeps search engines out (staging and previews). */
  NY_PUBLIC_SITES_NOINDEX?: string;
}

const UNAVAILABLE = 'The atelier is unavailable right now. Try again shortly.';
const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

/** Sends one request to the API Worker with the visitor's IP; never reaches the API without it. */
async function callApi(request: Request, env: Env, path: string, init: { method: string; body?: string; token?: string }): Promise<Response> {
  const upstream = new Request(`https://api.internal${path}`, {
    method: init.method,
    body: init.body,
    headers: {
      Accept: 'application/json',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
  });
  return env.API.fetch(forwardClientRequest(request, upstream));
}

/** JSON only: a plain cross-site form cannot send it, so cookies can't be used from another site. */
async function jsonBody(request: Request, limit: number): Promise<{ text: string } | Response> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ message: 'Expected JSON.' }, 415);
  const text = await request.text();
  if (new TextEncoder().encode(text).length > limit) return json({ message: 'The request is too large.' }, 413);
  return { text };
}

async function publicApi(request: Request, env: Env, path: string, method: string, maxBody?: number): Promise<Response> {
  let body: string | undefined;
  if (maxBody !== undefined) {
    const read = await jsonBody(request, maxBody);
    if (read instanceof Response) return read;
    body = read.text;
  }
  try {
    const response = await callApi(request, env, path, { method, body });
    const cors: Record<string, string> = path === '/api/size-charts' ? { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' } : {};
    return new Response(request.method === 'HEAD' ? null : await response.text(), {
      status: response.status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors },
    });
  } catch {
    return json({ message: UNAVAILABLE }, 503);
  }
}

async function account(request: Request, env: Env, path: string[]): Promise<Response> {
  const target = accountRoute(path, request.method);
  if (!target) return json({ message: 'Not found.' }, 404);
  const secure = new URL(request.url).protocol === 'https:';
  const cookie = customerCookie(secure), bind = bindingCookie(secure);
  const stored = readCookie(request.headers.get('cookie'), cookie.name);
  const token = stored ? fromBase64Url(stored) : null;
  if (target.signedIn && !token) return json({ message: 'Please sign in.' }, 401);

  let body: string | undefined;
  if (request.method !== 'GET') {
    const read = await jsonBody(request, 16 * 1024);
    if (read instanceof Response) return read;
    let parsed: Record<string, unknown>;
    try { parsed = read.text ? JSON.parse(read.text) as Record<string, unknown> : {}; }
    catch { return json({ message: 'Expected JSON.' }, 400); }
    if (target.path.endsWith('/auth/verify')) {
      // Only this browser's own start can carry a password into the sign-in.
      const rest = { ...parsed };
      delete rest.passwordBinding;
      const binding = unpackBinding(readCookie(request.headers.get('cookie'), bind.name), parsed.challengeId);
      parsed = binding ? { ...rest, passwordBinding: binding } : rest;
    }
    body = JSON.stringify(target.path.endsWith('/auth/start') ? startBody(parsed) : parsed);
  }

  let response: Response;
  try { response = await callApi(request, env, target.path, { method: target.method, body, token: target.signedIn ? token ?? undefined : undefined }); }
  catch { return json({ message: UNAVAILABLE }, 503); }
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;

  if (target.path.endsWith('/auth/start')) {
    const packed = response.ok ? packBinding(data) : null;
    delete data.passwordBinding;
    if (packed) return json(data, response.status, { 'Set-Cookie': `${bind.name}=${packed}; ${bind.attributes}; Max-Age=900` });
  }
  if (target.signsIn && response.ok && typeof data.token === 'string') {
    const expires = typeof data.expiresAt === 'string' && !Number.isNaN(Date.parse(data.expiresAt)) ? `; Expires=${new Date(data.expiresAt).toUTCString()}` : '';
    return json({ customer: data.customer }, 200, { 'Set-Cookie': `${cookie.name}=${encodeToken(data.token)}; ${cookie.attributes}${expires}` });
  }
  // Signed out, or the session ended: drop the cookie.
  const clear = target.signsOut || response.status === 401 ? { 'Set-Cookie': `${cookie.name}=; ${cookie.attributes}; Max-Age=0` } : undefined;
  return json(data, response.status, clear);
}

/** Passes a customer API call through unchanged (method, query, bearer token, body up to 64 KB), with the visitor's IP. */
async function customerApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  let body: ArrayBuffer | undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    body = await request.arrayBuffer();
    if (body.byteLength > 64 * 1024) return json({ message: 'The request is too large.' }, 413);
  }
  const headers = new Headers();
  for (const name of ['Accept', 'Authorization', 'Content-Type', 'User-Agent']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const upstream = new Request(`https://api.internal${url.pathname}${url.search}`, { method: request.method, headers, body, redirect: 'manual' });
  let response: Response;
  try { response = await env.API.fetch(forwardClientRequest(request, upstream)); }
  catch { return json({ message: UNAVAILABLE }, 503); }
  const out = new Headers(response.headers);
  out.set('Cache-Control', 'no-store');
  out.delete('Set-Cookie');
  return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, headers: out });
}

// robots.txt and sitemap.xml. While NY_PUBLIC_SITES_NOINDEX=1, or with no website address, search engines are kept out.
const PAGES = ['/', '/services', '/our-story', '/appointment', '/contact', '/shop', '/shop/new', '/shop/men', '/shop/women', '/shop/accessories', '/shop/collections', '/shop/all'];
const PRIVATE = ['/api/', '/account', '/appointment/reply', '/shop/saved', '/staff'];
const hidden = (env: Env) => env.NY_PUBLIC_SITES_NOINDEX === '1' || !env.NY_WEBSITE_ORIGIN;
const origin = (env: Env) => (env.NY_WEBSITE_ORIGIN ?? '').replace(/\/$/, '');
const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function robots(env: Env): Response {
  const body = hidden(env)
    ? 'User-agent: *\nDisallow: /\n'
    : `User-agent: *\nAllow: /\n${PRIVATE.map(path => `Disallow: ${path}`).join('\n')}\n\nSitemap: ${origin(env)}/sitemap.xml\n`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}

async function sitemap(request: Request, env: Env): Promise<Response> {
  if (hidden(env)) return new Response('Not found.', { status: 404 });
  const paths = [...PAGES];
  try {
    const response = await callApi(request, env, '/api/shop/catalogue', { method: 'GET' });
    if (response.ok) {
      const data = await response.json() as { products?: { id: string }[]; collections?: { id: string }[] };
      for (const product of data.products ?? []) paths.push(`/shop/product/${encodeURIComponent(product.id)}`);
      for (const collection of data.collections ?? []) paths.push(`/shop/collections/${encodeURIComponent(collection.id)}`);
    }
  } catch { /* pages only when the catalogue is unavailable */ }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map(path => `  <url><loc>${escapeXml(`${origin(env)}${path}`)}</loc></url>`).join('\n')}\n</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}

async function asset(request: Request, env: Env, path: string): Promise<Response> {
  const response = await env.ASSETS.fetch(new Request(new URL(path, request.url), { method: request.method }));
  if (response.status === 404) return new Response('Not found.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', cacheControl(path));
  return new Response(response.body, { status: response.status, headers });
}

const pageFile = (site: Site) => (site === 'store' ? '/shop/index.html' : '/index.html');

/** The catalogue for a product or collection page's details; null when it can't be read (the page still loads). */
async function catalogueFor(request: Request, env: Env): Promise<Catalogue | null> {
  try {
    const response = await callApi(request, env, '/api/shop/catalogue', { method: 'GET' });
    return response.ok ? await response.json() as Catalogue : null;
  } catch { return null; }
}

/** A page of either app: its index.html with this page's own title, description, preview and structured data. */
async function page(request: Request, env: Env, site: Site): Promise<Response> {
  const file = await asset(request, env, pageFile(site));
  const headers = new Headers(file.headers);
  headers.set('Cache-Control', 'no-cache');
  if (file.status !== 200 || request.method !== 'GET') return new Response(file.body, { status: file.status, headers });
  const url = new URL(request.url);
  const base = hidden(env) ? url.origin : origin(env);
  const meta = pageMeta(url.pathname, base, needsCatalogue(url.pathname) ? await catalogueFor(request, env) : null);
  headers.delete('Content-Length');
  headers.set('Content-Type', 'text/html; charset=utf-8');
  // A product or collection that no longer exists answers 404, so search engines drop it; the app still shows its page.
  return new Response(applyMeta(await file.text(), meta, base, !hidden(env)), { status: meta.notFound ? 404 : 200, headers });
}

export async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  // Public media in R2: website heroes and catalogue photos (serveHero allows only these two folders).
  if (url.pathname.startsWith('/uploads/heroes/') || url.pathname.startsWith('/uploads/catalogue/')) return env.MEDIA
    ? serveHero(request, env.MEDIA) : new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  const target = route(url.pathname, request.method);
  switch (target.kind) {
    case 'block': return json({ message: target.status === 404 ? 'Not found.' : 'Method not allowed.' }, target.status);
    case 'api': return publicApi(request, env, target.path, target.method, target.maxBody);
    case 'account': return account(request, env, target.path);
    case 'customer': return customerApi(request, env);
    case 'robots': return robots(env);
    case 'sitemap': return sitemap(request, env);
    case 'file': return asset(request, env, target.path);
    case 'page': return page(request, env, target.site);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    let response: Response;
    try { response = await handle(request, env); }
    catch { response = json({ message: UNAVAILABLE }, 503); }
    const headers = new Headers(response.headers);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    headers.set('X-Frame-Options', 'DENY');
    if (env.NY_PUBLIC_SITES_NOINDEX === '1') headers.set('X-Robots-Tag', 'noindex');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
} satisfies ExportedHandler<Env>;
