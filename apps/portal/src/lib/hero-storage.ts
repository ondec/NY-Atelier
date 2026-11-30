import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import { HeroMediaError, type HeroBucket } from '../../../../packages/shared/hero-media';
export async function cloudflareHeroStorage() {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const env = (await getCloudflareContext({ async: true })).env as unknown as {
        MEDIA?: HeroBucket;
        NY_WEBSITE_ORIGIN?: string;
        NY_HERO_MEDIA_LOCAL?: string;
    };
    if (!env.MEDIA) {
        throw new HeroMediaError(503, 'Media storage is unavailable. Try again.');
    }
    return { ...env, MEDIA: env.MEDIA };
}
export { heroMediaOrigin as heroOrigin } from '../../../../packages/shared/hero-media';
/** Only serveHero's validated heroes/<uuid>.<extension> keys can reach this local adapter. */
export const localHeroStorage: Pick<HeroBucket, 'head' | 'get'> = {
    async head(key) {
        try {
            const info = await stat(path.join(process.cwd(), 'public', 'uploads', key));
            return { size: info.size, httpEtag: '"' + info.size + '-' + info.mtimeMs + '"' };
        }
        catch {
            return null;
        }
    },
    async get(key, options) {
        const file = path.join(process.cwd(), 'public', 'uploads', key);
        try {
            await stat(file);
        }
        catch {
            return null;
        }
        const range = options?.range;
        return { body: Readable.toWeb(createReadStream(file, range ? { start: range.offset, end: range.offset + range.length - 1 } : undefined)) as ReadableStream<Uint8Array> };
    },
};
