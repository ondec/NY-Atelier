import { onCloudflare } from '@/lib/api-fetch';
import { cloudflareHeroStorage, localHeroStorage } from '@/lib/hero-storage';
import { serveHero } from '../../../../../../../packages/shared/hero-media';
// Catalogue photos in R2 (serveHero checks the folder and file name); the website serves the same paths.
export const runtime = 'nodejs';
async function media(request: Request) {
    try {
        return await serveHero(request, onCloudflare() ? (await cloudflareHeroStorage()).MEDIA : localHeroStorage);
    }
    catch {
        return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
}
export const GET = media;
export const HEAD = media;
