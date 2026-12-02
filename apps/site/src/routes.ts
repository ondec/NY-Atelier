// Which part of ny-site answers a request: a built file, a page of one of the two apps, one of the named public
// API calls, customer account calls, or robots.txt / sitemap.xml. Ported from the portal's src/lib/public-sites.ts
// (siteRoute) and its public API routes; on Cloudflare this Worker serves the sites instead of the portal.
export type Site = 'website' | 'store';

export type Route =
  | { kind: 'file'; path: string }
  | { kind: 'page'; site: Site }
  | { kind: 'api'; path: string; method: string; maxBody?: number }
  | { kind: 'account'; path: string[] }
  | { kind: 'customer' }
  | { kind: 'robots' }
  | { kind: 'sitemap' }
  | { kind: 'block'; status: 404 | 405 };

const uuid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
const reading = (method: string) => method === 'GET' || method === 'HEAD';

/** The shop is its own built app, living under /shop on the website. */
export function siteFor(pathname: string): { site: Site; inner: string } {
  const shop = pathname === '/shop' || pathname.startsWith('/shop/');
  return shop ? { site: 'store', inner: pathname.slice('/shop'.length) || '/' } : { site: 'website', inner: pathname };
}

/** The public API calls both sites make (the shop shares the website's address). */
function apiRoute(pathname: string, method: string): Route {
  // Customer sign-in and account calls: checked one by one in account.ts.
  if (pathname.startsWith('/api/account/')) {
    return ['GET', 'POST', 'PATCH'].includes(method) ? { kind: 'account', path: pathname.slice('/api/account/'.length).split('/') } : { kind: 'block', status: 405 };
  }
  // The customer API itself (mobile app sign-in, account and bookings, and the emailed sign-in link). Live has no
  // separate API address: the app and the link use the site's address, and the API checks every call itself.
  if (pathname.startsWith('/api/customer/')) {
    return ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method) ? { kind: 'customer' } : { kind: 'block', status: 405 };
  }
  // Appointment replies from the email link.
  const reply = pathname.match(/^\/api\/consultations\/([^/]+)\/(view|reply)$/);
  if (reply && uuid.test(reply[1])) return method === 'POST' ? { kind: 'api', path: pathname, method, maxBody: 4 * 1024 } : { kind: 'block', status: 405 };
  if (pathname === '/api/consultations') return method === 'POST' ? { kind: 'api', path: pathname, method, maxBody: 16 * 1024 } : { kind: 'block', status: 405 };
  if (pathname === '/api/shop/catalogue' || pathname === '/api/size-charts') return reading(method) ? { kind: 'api', path: pathname, method: 'GET' } : { kind: 'block', status: 405 };
  return { kind: 'block', status: 404 };
}

export function route(pathname: string, method: string): Route {
  if (pathname === '/api' || pathname.startsWith('/api/')) return apiRoute(pathname, method);
  const { site, inner } = siteFor(pathname);
  if (site === 'website' && (inner === '/robots.txt' || inner === '/sitemap.xml')) {
    return reading(method) ? { kind: inner === '/robots.txt' ? 'robots' : 'sitemap' } : { kind: 'block', status: 405 };
  }
  if (pathname.split('/').some(part => part === '..' || part.startsWith('.'))) return { kind: 'block', status: 404 };
  if (!reading(method)) return { kind: 'block', status: 405 };
  // Files (anything with an extension) come from the site's build; every other path is a page of the app.
  return /\.[a-z0-9]+$/i.test(inner) ? { kind: 'file', path: pathname } : { kind: 'page', site };
}

/** Hashed build files keep a year; photos, videos and fonts a day; pages are never cached so a deploy shows at once. */
export function cacheControl(pathname: string): string {
  const { inner } = siteFor(pathname);
  if (inner.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  if (/^\/(images|videos|products|fonts)\//.test(inner)) return 'public, max-age=86400, stale-while-revalidate=604800';
  return 'no-cache';
}
