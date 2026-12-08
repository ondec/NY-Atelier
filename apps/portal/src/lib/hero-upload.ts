// Hero photo and video uploads, and catalogue photo uploads (?folder=catalogue), on Cloudflare. worker.ts calls this before OpenNext, because OpenNext reads every
// request body into memory first: a 100 MB video would not fit in a Worker. Here the body streams straight to R2.
import { forwardClientRequest } from '../../../../packages/shared/api-client';
import { HeroMediaError, heroMediaOrigin, mediaFolder, uploadHero, type HeroBucket } from '../../../../packages/shared/hero-media';
import { sameOrigin } from './request-security';
import { tokenFromCookie } from './staff-cookie';
import { can, staffRoles, type StaffIdentity } from './staff-permissions';

export interface HeroUploadEnv {
  API?: { fetch(request: Request): Promise<Response> };
  MEDIA?: HeroBucket;
  NY_WEBSITE_ORIGIN?: string;
  NY_HERO_MEDIA_LOCAL?: string;
}

export const isHeroUpload = (request: Request) => request.method === 'POST' && new URL(request.url).pathname === '/api/studio/media';

/** The same check as canManageCatalogue, without Next: the signed-in staff member, asked of the API each time. */
async function managesCatalogue(request: Request, env: HeroUploadEnv): Promise<boolean> {
  const token = tokenFromCookie(request.headers.get('cookie'));
  if (!token || !env.API) return false;
  try {
    const upstream = new Request('https://api.internal/api/staff/auth/me', { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    const response = await env.API.fetch(forwardClientRequest(request, upstream));
    if (!response.ok) return false;
    const { staff } = await response.json() as { staff?: StaffIdentity };
    return Boolean(staff && staffRoles.includes(staff.role) && Array.isArray(staff.permissions) && can(staff, 'catalogue.manage'));
  } catch { return false; }
}

export async function heroUpload(request: Request, env: HeroUploadEnv): Promise<Response> {
  const headers = { 'Cache-Control': 'no-store', Vary: 'Cookie' };
  if (!sameOrigin(request) || !await managesCatalogue(request, env)) return Response.json({ message: 'Manage the catalogue in NY Office.' }, { status: 403, headers });
  try {
    const folder = mediaFolder(new URL(request.url).searchParams.get('folder'));
    if (!folder) throw new HeroMediaError(422, 'Choose where the upload belongs.');
    if (!env.MEDIA) throw new HeroMediaError(503, 'Media storage is unavailable. Try again.');
    const origin = heroMediaOrigin(env, request);
    return Response.json({ path: origin + await uploadHero(request, env.MEDIA, undefined, folder) }, { headers });
  } catch (error) {
    const known = error instanceof HeroMediaError;
    return Response.json({ message: known ? error.message : 'Media storage is unavailable. Try again.' }, { status: known ? error.status : 503, headers });
  }
}
